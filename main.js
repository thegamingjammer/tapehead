'use strict';

const { app, BrowserWindow, ipcMain, dialog, protocol, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { Readable } = require('stream');
const { spawn } = require('child_process');

const UI_DIR = path.join(__dirname, 'src');
const HOST = 'tapehead';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);
const allowedMedia = new Set();

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

async function serveFile(filePath, request) {
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const size = stat.size;
  const type = mimeFor(filePath);
  const range = request.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = 0;
    let end = size - 1;
    if (m) {
      if (m[1] === '' && m[2] !== '') {
        start = Math.max(0, size - parseInt(m[2], 10));
      } else {
        start = parseInt(m[1] || '0', 10);
        if (m[2] !== '') end = Math.min(parseInt(m[2], 10), size - 1);
      }
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    const stream = fs.createReadStream(filePath, { start, end });
    return new Response(Readable.toWeb(stream), {
      status: 206,
      headers: {
        'Content-Type': type,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
      },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(filePath)), {
    status: 200,
    headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' },
  });
}

function registerProtocol() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    if (url.host !== HOST) return new Response('Not found', { status: 404 });
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/media/')) {
      const file = pathname.slice('/media/'.length);
      if (!allowedMedia.has(file)) return new Response('Forbidden', { status: 403 });
      return serveFile(file, request);
    }
    if (pathname.startsWith('/ui/')) {
      const rel = pathname.slice('/ui/'.length);
      const full = path.normalize(path.join(UI_DIR, rel));
      if (!full.startsWith(UI_DIR)) return new Response('Forbidden', { status: 403 });
      return serveFile(full, request);
    }
    return new Response('Not found', { status: 404 });
  });
}

/* ffmpeg */

function ffmpegPath() {
  try {
    let p = require('ffmpeg-static');
    if (p) {
      p = p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
      if (fs.existsSync(p)) return p;
    }
  } catch {
    /* fall through to PATH */
  }
  return 'ffmpeg';
}

function runFfmpeg(args, { collect = 'stderr' } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), args, { windowsHide: true });
    const out = [];
    const err = [];
    proc.stdout.on('data', (d) => out.push(d));
    proc.stderr.on('data', (d) => err.push(d));
    proc.on('error', reject);
    proc.on('close', (code) => {
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

async function probe(file) {
  const isImage = IMAGE_EXT.has(path.extname(file).toLowerCase());
  const { stderr } = await runFfmpeg(['-hide_banner', '-i', file]);
  const info = { path: file, name: path.basename(file), isImage, duration: 0, fps: 29.97, width: 0, height: 0, hasAudio: false };
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (dur) info.duration = +dur[1] * 3600 + +dur[2] * 60 + parseFloat(dur[3]);
  const vid = /Stream #\d+:\d+[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})[^\n]*/.exec(stderr);
  if (vid) {
    info.width = parseInt(vid[1], 10);
    info.height = parseInt(vid[2], 10);
    const fps = /(\d+(?:\.\d+)?)\s*fps/.exec(vid[0]) || /(\d+(?:\.\d+)?)\s*tbr/.exec(vid[0]);
    if (fps) info.fps = parseFloat(fps[1]);
  }
  info.hasAudio = /Stream #\d+:\d+[^\n]*Audio:/.test(stderr);
  if (isImage) {
    info.duration = 0;
    info.hasAudio = false;
  }
  return info;
}

/* Export jobs: the renderer pulls decoded frames, runs the shader chain, pushes finished frames. */

class FrameReader {
  constructor(stream, frameSize) {
    this.stream = stream;
    this.frameSize = frameSize;
    this.chunks = [];
    this.buffered = 0;
    this.ended = false;
    this.waiters = [];
    stream.on('data', (c) => {
      this.chunks.push(c);
      this.buffered += c.length;
      if (this.buffered > frameSize * 6) stream.pause();
      this.flush();
    });
    stream.on('end', () => {
      this.ended = true;
      this.flush();
    });
  }

  take() {
    if (this.buffered < this.frameSize) return null;
    const out = Buffer.allocUnsafe(this.frameSize);
    let off = 0;
    while (off < this.frameSize) {
      const c = this.chunks[0];
      const need = this.frameSize - off;
      if (c.length <= need) {
        c.copy(out, off);
        off += c.length;
        this.chunks.shift();
      } else {
        c.copy(out, off, 0, need);
        this.chunks[0] = c.subarray(need);
        off += need;
      }
    }
    this.buffered -= this.frameSize;
    if (this.buffered < this.frameSize * 3) this.stream.resume();
    return out;
  }

  flush() {
    while (this.waiters.length) {
      const f = this.take();
      if (f) this.waiters.shift()(f);
      else if (this.ended) this.waiters.shift()(null);
      else break;
    }
  }

  next() {
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      this.flush();
    });
  }
}

let job = null;

function tempPath(name) {
  const dir = path.join(app.getPath('temp'), 'tapehead');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

function killJob() {
  if (!job) return;
  for (const p of [job.decoder, job.encoder]) {
    if (p && p.exitCode === null) {
      try {
        p.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }
  }
  if (job.audioFile) fs.rm(job.audioFile, { force: true }, () => {});
  job = null;
}

function encoderArgs(opts, audioFile) {
  const args = ['-hide_banner', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${opts.outW}x${opts.outH}`, '-r', String(opts.fps), '-i', 'pipe:0'];
  if (audioFile) args.push('-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', audioFile);
  args.push('-vf', 'vflip');
  const fmt = opts.format;
  if (fmt === 'prores') {
    args.push('-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le');
    if (audioFile) args.push('-c:a', 'pcm_s16le');
  } else if (fmt === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', String(opts.crf + 14), '-b:v', '0', '-pix_fmt', 'yuv420p', '-row-mt', '1');
    if (audioFile) args.push('-c:a', 'libopus', '-b:a', '160k');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(opts.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
    if (audioFile) args.push('-c:a', 'aac', '-b:a', '192k');
  }
  if (audioFile) args.push('-shortest');
  args.push(opts.output);
  return args;
}

function decoderArgs(opts) {
  const vf = `fps=${opts.fps},scale=${opts.decW}:${opts.decH}:flags=${opts.pixel ? 'neighbor' : 'area'},format=rgba`;
  if (opts.isImage) {
    return ['-hide_banner', '-loop', '1', '-framerate', String(opts.fps), '-i', opts.input, '-t', String(opts.duration), '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'];
  }
  return ['-hide_banner', '-ss', String(opts.start), '-i', opts.input, '-t', String(opts.duration), '-an', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'];
}

function registerIpc() {
  ipcMain.handle('media:open', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, {
      title: 'Open video or image',
      properties: ['openFile'],
      filters: [
        { name: 'Video and images', extensions: ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('media:load', async (_e, file) => {
    allowedMedia.add(file);
    const info = await probe(file);
    info.url = `app://${HOST}/media/${encodeURIComponent(file)}`;
    return info;
  });

  ipcMain.handle('media:proxy', async (_e, file) => {
    const out = tempPath(`proxy-${Date.now()}.mp4`);
    const { code, stderr } = await runFfmpeg([
      '-hide_banner', '-y', '-i', file, '-vf', 'scale=-2:min(720\\,ih)', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', out,
    ]);
    if (code !== 0) throw new Error(stderr.split('\n').slice(-4).join(' '));
    allowedMedia.add(out);
    return `app://${HOST}/media/${encodeURIComponent(out)}`;
  });

  ipcMain.handle('audio:extract', async (_e, { file, start, duration }) => {
    const { code, stdout, stderr } = await runFfmpeg([
      '-hide_banner', '-ss', String(start), '-i', file, '-t', String(duration), '-vn', '-ac', '2', '-ar', '48000', '-f', 'f32le', 'pipe:1',
    ]);
    if (code !== 0 && !stdout.length) throw new Error(stderr.split('\n').slice(-3).join(' '));
    return new Uint8Array(stdout.buffer, stdout.byteOffset, stdout.byteLength);
  });

  ipcMain.handle('export:pickOutput', async (e, { suggested, format }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const ext = format === 'prores' ? 'mov' : format === 'webm' ? 'webm' : 'mp4';
    const res = await dialog.showSaveDialog(win, {
      title: 'Export video',
      defaultPath: path.join(app.getPath('videos'), `${suggested}.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    return res.canceled ? null : res.filePath;
  });

  ipcMain.handle('export:begin', async (_e, opts) => {
    killJob();
    job = { opts, audioFile: null, audioStream: null, decoder: null, encoder: null, reader: null, stderr: '' };
    if (opts.withAudio) {
      job.audioFile = tempPath(`audio-${Date.now()}.f32`);
      job.audioStream = fs.createWriteStream(job.audioFile);
    }
    return true;
  });

  ipcMain.handle('export:audioChunk', async (_e, data) => {
    if (!job || !job.audioStream) return false;
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (!job.audioStream.write(buf)) await new Promise((r) => job.audioStream.once('drain', r));
    return true;
  });

  ipcMain.handle('export:startVideo', async () => {
    if (!job) throw new Error('No export in progress');
    const { opts } = job;
    if (job.audioStream) {
      await new Promise((r) => job.audioStream.end(r));
      job.audioStream = null;
    }
    const ff = ffmpegPath();
    job.decoder = spawn(ff, decoderArgs(opts), { windowsHide: true });
    job.encoder = spawn(ff, encoderArgs(opts, job.audioFile), { windowsHide: true });
    job.decoder.stderr.on('data', () => {});
    job.encoder.stderr.on('data', (d) => {
      job && (job.stderr = (job.stderr + d.toString()).slice(-4000));
    });
    job.encoder.stdin.on('error', () => {});
    job.encoderDone = new Promise((resolve) => job.encoder.on('close', (code) => resolve(code)));
    job.reader = new FrameReader(job.decoder.stdout, opts.decW * opts.decH * 4);
    return true;
  });

  ipcMain.handle('export:readFrame', async () => {
    if (!job || !job.reader) return null;
    const f = await job.reader.next();
    if (!f) return null;
    return new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  });

  ipcMain.handle('export:writeFrame', async (_e, data) => {
    if (!job || !job.encoder) return false;
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (!job.encoder.stdin.write(buf)) await new Promise((r) => job.encoder.stdin.once('drain', r));
    return true;
  });

  ipcMain.handle('export:finish', async () => {
    if (!job || !job.encoder) return { ok: false, error: 'No export in progress' };
    job.encoder.stdin.end();
    const code = await job.encoderDone;
    const output = job.opts.output;
    const stderr = job.stderr;
    killJob();
    if (code !== 0) return { ok: false, error: stderr.split('\n').filter(Boolean).slice(-3).join(' ') };
    return { ok: true, output };
  });

  ipcMain.handle('export:cancel', async () => {
    const output = job && job.opts.output;
    killJob();
    if (output) setTimeout(() => fs.rm(output, { force: true }, () => {}), 300);
    return true;
  });

  ipcMain.handle('snapshot:save', async (e, { data, suggested }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showSaveDialog(win, {
      title: 'Save frame',
      defaultPath: path.join(app.getPath('pictures'), `${suggested}.png`),
      filters: [{ name: 'PNG', extensions: ['png'] }],
    });
    if (res.canceled) return null;
    await fsp.writeFile(res.filePath, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    return res.filePath;
  });

  const presetDir = () => path.join(app.getPath('userData'), 'presets');

  ipcMain.handle('presets:list', async () => {
    const dir = presetDir();
    await fsp.mkdir(dir, { recursive: true });
    const out = [];
    for (const f of await fsp.readdir(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const data = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
        out.push({ file: f, name: data.name || f.replace(/\.json$/, ''), values: data.values });
      } catch {
        /* skip unreadable preset */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });

  ipcMain.handle('presets:save', async (_e, { name, values }) => {
    const dir = presetDir();
    await fsp.mkdir(dir, { recursive: true });
    const safe = name.replace(/[^a-z0-9 _-]/gi, '').trim() || 'preset';
    await fsp.writeFile(path.join(dir, `${safe}.json`), JSON.stringify({ name, values }, null, 2));
    return true;
  });

  ipcMain.handle('presets:delete', async (_e, file) => {
    await fsp.rm(path.join(presetDir(), path.basename(file)), { force: true });
    return true;
  });

  ipcMain.handle('presets:import', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, { title: 'Import preset', properties: ['openFile'], filters: [{ name: 'Preset', extensions: ['json'] }] });
    if (res.canceled || !res.filePaths.length) return null;
    return JSON.parse(await fsp.readFile(res.filePaths[0], 'utf8'));
  });

  ipcMain.handle('presets:export', async (e, { name, values }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showSaveDialog(win, {
      title: 'Export preset',
      defaultPath: `${name}.json`,
      filters: [{ name: 'Preset', extensions: ['json'] }],
    });
    if (res.canceled) return null;
    await fsp.writeFile(res.filePath, JSON.stringify({ name, values }, null, 2));
    return res.filePath;
  });

  ipcMain.handle('shell:reveal', (_e, file) => shell.showItemInFolder(file));
  ipcMain.handle('app:version', () => app.getVersion());

  ipcMain.handle('shot:write', async (_e, { file, data }) => {
    await fsp.writeFile(file, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    return true;
  });
}

/* Command line: --shot <file> --at <seconds> --preset <name> --out <png> [--size WxH] renders one frame and quits. */
function parseShotArgs() {
  const argv = process.argv;
  const i = argv.indexOf('--shot');
  if (i < 0) return null;
  const get = (flag, def) => {
    const k = argv.indexOf(flag);
    return k >= 0 && argv[k + 1] !== undefined ? argv[k + 1] : def;
  };
  return {
    file: get('--file', null),
    at: parseFloat(get('--at', '5')),
    preset: get('--preset', null),
    out: get('--out', path.join(process.cwd(), 'shot.png')),
    size: get('--size', '1440x1080'),
    set: get('--set', ''),
    ui: argv.includes('--ui'),
    play: parseFloat(get('--play', '0')),
    exportTo: get('--export', null),
    dur: parseFloat(get('--dur', '4')),
    format: get('--format', 'mp4'),
    select: get('--select', null),
  };
}

// Test runs never make a sound.
if (process.argv.includes('--shot')) app.commandLine.appendSwitch('mute-audio');

function createWindow() {
  const shot = parseShotArgs();
  const win = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#161718',
    title: 'Tapehead',
    icon: path.join(__dirname, 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1d1e20', symbolColor: '#cfd0d2', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  Menu.setApplicationMenu(null);
  if (shot && shot.file) allowedMedia.add(shot.file);
  win.loadURL(`app://${HOST}/ui/index.html`);
  win.once('ready-to-show', () => {
    if (!shot || shot.ui) win.show();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  ipcMain.removeHandler('shot:config');
  ipcMain.handle('shot:config', () => shot);
  if (shot) {
    ipcMain.handleOnce('shot:done', async (_e, msg) => {
      if (msg) console.log(msg);
      if (shot.ui) {
        const img = await win.webContents.capturePage();
        await fsp.writeFile(shot.out.replace(/\.png$/, '-ui.png'), img.toPNG());
      }
      setTimeout(() => app.quit(), 50);
      return true;
    });
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log('[renderer]', e.message);
    });
  }
}

app.whenReady().then(() => {
  registerProtocol();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  killJob();
  app.quit();
});

