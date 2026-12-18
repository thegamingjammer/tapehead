import { MODULES, BUILTIN_PRESETS, GLITCH_TYPES, defaultValues, applyPartial } from './params.js';
import { Pipeline } from './pipeline.js';
import { buildUniforms, signalSize } from './fx.js';
import { glitchState, scheduledEvents, manualEvent, trackingMeter } from './glitch.js';
import { LiveAudio } from './audio.js';
import { Osd } from './osd.js';
import { SegmentDisplay } from './segment.js';
import { buildControl } from './controls.js';
import { runExport, ExportCancelled } from './exporter.js';
import { detectGrid, artLayout } from './pixelgrid.js';

const api = window.tapehead;
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const clone = (v) => JSON.parse(JSON.stringify(v));
const STORE = 'tapehead.session.v1';

const video = $('video');
const canvas = $('screen');
const stage = $('stage');

const state = {
  values: defaultValues(),
  preset: { name: 'Rental copy', values: defaultValues() },
  userPresets: [],
  selected: 'vhs',
  search: '',
  media: null,
  image: null,
  transport: 'stop',
  transportAt: performance.now(),
  hits: [],
  transient: [],
  compare: false,
  split: 0.5,
  volume: 0.8,
  muted: false,
  power: { on: true, at: -1e9 },
  undo: [],
  redo: [],
  committed: null,
  needsUpload: false,
  exporting: false,
};

let pipe;
let audio = null;
const osd = new Osd();
const counter = new SegmentDisplay($('counter'));
const controls = new Map();

/* ---------- utilities ---------- */

function clock(t, withHours = true) {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return withHours ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

function parseClock(text) {
  const parts = String(text).trim().split(':').map((x) => parseFloat(x));
  if (parts.some((x) => !Number.isFinite(x))) return null;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
}

let toastTimer = 0;
function toast(msg, action) {
  const t = $('toast');
  t.textContent = msg;
  if (action) {
    const b = el('button', null, action.label);
    b.addEventListener('click', action.run);
    t.append(b);
  }
  t.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), action ? 6000 : 3200);
}

function fileStem(name) {
  return name.replace(/\.[^.]+$/, '');
}

function mediaFps() {
  const sel = state.values.input.fps;
  if (sel !== 'Source') return parseFloat(sel);
  return state.media && state.media.fps ? state.media.fps : 29.97;
}

/* ---------- values, undo, persistence ---------- */

function sameValues(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function commit() {
  const snap = clone(state.values);
  if (state.committed && !sameValues(state.committed, snap)) {
    state.undo.push(state.committed);
    if (state.undo.length > 120) state.undo.shift();
    state.redo = [];
  }
  state.committed = snap;
}

function valuesChanged({ commitNow = false, rebuild = false } = {}) {
  if (commitNow) commit();
  pixelModeChanged();
  if (audio) audio.configure(state.values);
  refreshPresetLabel();
  refreshRack();
  refreshMarks();
  if (rebuild) renderInspector();
  persistSoon();
}

function setValues(v, { record = true } = {}) {
  state.values = clone(v);
  if (record) commit();
  else state.committed = clone(state.values);
  syncControls();
  valuesChanged({ rebuild: true });
}

function undo() {
  if (!state.undo.length) return;
  state.redo.push(clone(state.values));
  const prev = state.undo.pop();
  setValues(prev, { record: false });
  toast('Undone');
}

function redo() {
  if (!state.redo.length) return;
  state.undo.push(clone(state.values));
  const next = state.redo.pop();
  setValues(next, { record: false });
  toast('Redone');
}

let persistTimer = 0;
function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      localStorage.setItem(
        STORE,
        JSON.stringify({
          values: state.values,
          preset: state.preset,
          selected: state.selected,
          file: state.media ? state.media.path : null,
          volume: state.volume,
          muted: state.muted,
        }),
      );
    } catch {
      /* storage full or unavailable */
    }
  }, 300);
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (!saved) return null;
    if (saved.values) state.values = applyPartial(saved.values);
    if (saved.preset) state.preset = { name: saved.preset.name, values: applyPartial(saved.preset.values) };
    if (saved.selected && MODULES.some((m) => m.id === saved.selected)) state.selected = saved.selected;
    if (typeof saved.volume === 'number') state.volume = saved.volume;
    state.muted = !!saved.muted;
    return saved.file || null;
  } catch {
    return null;
  }
}

/* ---------- rack and inspector ---------- */

function buildRack() {
  const list = $('rackList');
  list.innerHTML = '';
  MODULES.forEach((m, i) => {
    const li = el('li', 'rack-item');
    li.dataset.id = m.id;
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    const num = el('span', 'rack-num', String(i + 1).padStart(2, '0'));
    const name = el('span', 'rack-name', m.name);
    const led = el('button', 'rack-led');
    led.type = 'button';
    led.title = m.fixed ? 'Always on' : `Turn ${m.name} on or off`;
    if (m.fixed) led.classList.add('is-fixed');
    led.addEventListener('click', (e) => {
      e.stopPropagation();
      if (m.fixed) return;
      state.values[m.id].enabled = !state.values[m.id].enabled;
      valuesChanged({ commitNow: true });
      if (state.selected === m.id) renderInspectorHead();
    });
    li.append(num, name, led);
    li.addEventListener('click', () => selectModule(m.id));
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectModule(m.id);
      }
    });
    list.append(li);
  });
  refreshRack();
}

function refreshRack() {
  for (const li of $('rackList').children) {
    const id = li.dataset.id;
    const on = state.values[id].enabled;
    li.classList.toggle('is-selected', id === state.selected && !state.search);
    li.classList.toggle('is-off', !on);
    li.querySelector('.rack-led').classList.toggle('is-on', on);
    const q = state.search.trim().toLowerCase();
    const m = MODULES.find((x) => x.id === id);
    li.classList.toggle('is-match', !!q && (m.name.toLowerCase().includes(q) || m.params.some((p) => p.label.toLowerCase().includes(q))));
  }
}

function selectModule(id) {
  state.selected = id;
  if (state.search) {
    state.search = '';
    $('searchInput').value = '';
  }
  refreshRack();
  renderInspector();
  persistSoon();
}

function onParam(mid, pid) {
  return (value, isCommit) => {
    state.values[mid][pid] = value;
    valuesChanged({ commitNow: isCommit });
    if (mid === 'deck' || mid === 'glitch') osd.key = '';
  };
}

function renderInspectorHead() {
  const head = $('inspHead');
  head.innerHTML = '';
  if (state.search) {
    const row = el('div', 'insp-titlerow');
    row.append(el('h2', 'insp-title', 'Search'));
    head.append(row, el('p', 'insp-blurb', `Controls matching "${state.search.trim()}".`));
    return;
  }
  const idx = MODULES.findIndex((m) => m.id === state.selected);
  const m = MODULES[idx];
  const row = el('div', 'insp-titlerow');
  row.append(el('span', 'insp-num', String(idx + 1).padStart(2, '0')), el('h2', 'insp-title', m.name));
  head.append(row, el('p', 'insp-blurb', m.blurb));
  const actions = el('div', 'insp-actions');
  if (!m.fixed) {
    const sw = el('button', 'power-switch');
    sw.type = 'button';
    const on = state.values[m.id].enabled;
    sw.classList.toggle('is-on', on);
    sw.append(el('span', 'lamp'), document.createTextNode(on ? 'On' : 'Off'));
    sw.setAttribute('aria-pressed', on ? 'true' : 'false');
    sw.addEventListener('click', () => {
      state.values[m.id].enabled = !state.values[m.id].enabled;
      valuesChanged({ commitNow: true });
      renderInspectorHead();
    });
    actions.append(sw);
  }
  const reset = el('button', 'btn btn-quiet btn-small');
  reset.type = 'button';
  reset.innerHTML = '<svg><use href="#i-reset"/></svg>';
  reset.append(document.createTextNode('Reset section'));
  reset.addEventListener('click', () => {
    const d = defaultValues()[m.id];
    d.enabled = state.values[m.id].enabled;
    state.values[m.id] = d;
    syncControls();
    valuesChanged({ commitNow: true });
  });
  actions.append(reset);
  if (m.id === 'glitch') {
    const reroll = el('button', 'btn btn-quiet btn-small');
    reroll.type = 'button';
    reroll.innerHTML = '<svg><use href="#i-dice"/></svg>';
    reroll.append(document.createTextNode('New seed'));
    reroll.addEventListener('click', () => {
      state.values.glitch.seed = 1 + Math.floor(Math.random() * 999);
      syncControls();
      valuesChanged({ commitNow: true });
    });
    actions.append(reroll);
  }
  head.append(actions);
}

function renderInspector() {
  renderInspectorHead();
  const body = $('inspBody');
  body.innerHTML = '';
  controls.clear();
  const add = (m, p) => {
    const c = buildControl(p, state.values[m.id][p.id], onParam(m.id, p.id));
    controls.set(`${m.id}.${p.id}`, c);
    body.append(c.el);
  };
  const q = state.search.trim().toLowerCase();
  if (q) {
    let any = false;
    for (const m of MODULES) {
      const hitsModule = m.name.toLowerCase().includes(q);
      const ps = m.params.filter((p) => hitsModule || p.label.toLowerCase().includes(q));
      if (!ps.length) continue;
      any = true;
      const g = el('button', 'insp-group menu-item', m.name);
      g.type = 'button';
      g.addEventListener('click', () => selectModule(m.id));
      body.append(g);
      ps.forEach((p) => add(m, p));
    }
    if (!any) body.append(el('p', 'insp-empty', 'No control has that name. Try "noise", "color" or "scan".'));
    return;
  }
  const m = MODULES.find((x) => x.id === state.selected);
  m.params.forEach((p) => add(m, p));
}

function syncControls() {
  for (const [key, c] of controls) {
    const [mid, pid] = key.split('.');
    c.set(state.values[mid][pid]);
  }
  renderInspectorHead();
}

/* ---------- presets ---------- */

function refreshPresetLabel() {
  const n = $('presetName');
  n.textContent = state.preset.name;
  n.classList.toggle('is-edited', !sameValues(state.values, state.preset.values));
}

async function loadUserPresets() {
  try {
    state.userPresets = await api.listPresets();
  } catch {
    state.userPresets = [];
  }
}

function applyPreset(name, partial) {
  const v = applyPartial(partial);
  state.preset = { name, values: clone(v) };
  setValues(v);
  osd.key = '';
  pipe && pipe.resetHistory();
}

function closeMenu() {
  $('presetMenu').hidden = true;
  $('presetBtn').setAttribute('aria-expanded', 'false');
}

function openMenu() {
  const menu = $('presetMenu');
  menu.innerHTML = '';
  const item = (name, note, onClick, opts = {}) => {
    const b = el('button', 'menu-item');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    if (opts.current) b.classList.add('is-current');
    const text = el('span', 'mi-text');
    text.append(el('span', 'mi-name', name));
    if (note) text.append(el('span', 'mi-note', note));
    b.append(text);
    if (opts.onDelete) {
      const del = el('span', 'mi-del');
      del.innerHTML = '<svg><use href="#i-x"/></svg>';
      del.title = 'Delete this look';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        opts.onDelete();
      });
      b.append(del);
    }
    b.addEventListener('click', () => {
      closeMenu();
      onClick();
    });
    menu.append(b);
  };
  menu.append(el('div', 'menu-group', 'Built-in looks'));
  for (const p of BUILTIN_PRESETS) item(p.name, p.note, () => applyPreset(p.name, p.values), { current: p.name === state.preset.name });
  if (state.userPresets.length) {
    menu.append(el('div', 'menu-sep'), el('div', 'menu-group', 'Your looks'));
    for (const p of state.userPresets) {
      item(p.name, null, () => applyPreset(p.name, p.values), {
        current: p.name === state.preset.name,
        onDelete: async () => {
          await api.deletePreset(p.file);
          await loadUserPresets();
          openMenu();
          toast(`Deleted "${p.name}"`);
        },
      });
    }
  }
  menu.append(el('div', 'menu-sep'));
  item('Save current look', null, () => askName());
  item('Import a look', null, async () => {
    const data = await api.importPreset();
    if (!data || !data.values) return;
    await api.savePreset({ name: data.name || 'Imported look', values: data.values });
    await loadUserPresets();
    applyPreset(data.name || 'Imported look', data.values);
    toast(`Imported "${data.name || 'Imported look'}"`);
  });
  item('Export this look to a file', null, async () => {
    const path = await api.exportPreset({ name: state.preset.name, values: state.values });
    if (path) toast('Look saved to file');
  });
  menu.hidden = false;
  $('presetBtn').setAttribute('aria-expanded', 'true');
  const first = menu.querySelector('.menu-item');
  if (first) first.focus();
}

function askName() {
  const modal = $('nameModal');
  const input = $('nameInput');
  input.value = sameValues(state.values, state.preset.values) ? state.preset.name : `${state.preset.name} 2`;
  modal.hidden = false;
  input.focus();
  input.select();
  const done = async (ok) => {
    modal.hidden = true;
    $('nameOk').onclick = null;
    $('nameCancel').onclick = null;
    input.onkeydown = null;
    if (!ok) return;
    const name = input.value.trim();
    if (!name) return;
    await api.savePreset({ name, values: state.values });
    await loadUserPresets();
    state.preset = { name, values: clone(state.values) };
    refreshPresetLabel();
    persistSoon();
    toast(`Saved "${name}"`);
  };
  $('nameOk').onclick = () => done(true);
  $('nameCancel').onclick = () => done(false);
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') done(true);
    if (e.key === 'Escape') done(false);
  };
}

/* ---------- media and transport ---------- */

function setTransport(t) {
  if (state.transport !== t) state.transportAt = performance.now();
  state.transport = t;
  osd.key = '';
  const playing = t === 'play' || t === 'ff';
  $('playIcon').innerHTML = `<use href="#i-${playing ? 'pause' : 'play'}"/>`;
  $('playBtn').classList.toggle('is-active', t === 'play');
  $('ffBtn').classList.toggle('is-active', t === 'ff');
  $('rewBtn').classList.toggle('is-active', t === 'rew');
  $('counterMode').textContent = { play: 'PLAY', pause: 'PAUSE', stop: 'STOP', ff: 'FF', rew: 'REW' }[t];
}

function isVideo() {
  return state.media && !state.media.isImage;
}

function currentTime() {
  if (!state.media) return 0;
  if (state.media.isImage) return (performance.now() - state.imageStart) / 1000;
  return video.currentTime || 0;
}

function play() {
  if (!state.media) return;
  if (audio) audio.resume();
  if (isVideo()) {
    video.playbackRate = 1;
    if (video.ended) video.currentTime = 0;
    video.play().catch(() => {});
  }
  setTransport('play');
}

function pause() {
  if (!state.media) return;
  if (isVideo()) video.pause();
  video.playbackRate = 1;
  setTransport('pause');
}

function togglePlay() {
  if (state.transport === 'play' || state.transport === 'ff') pause();
  else play();
}

function stop() {
  if (!state.media) return;
  if (isVideo()) {
    video.pause();
    video.currentTime = 0;
  }
  setTransport('stop');
}

function fastForward() {
  if (!isVideo()) return;
  if (state.transport === 'ff') return play();
  if (audio) audio.resume();
  video.playbackRate = Math.min(16, state.values.deck.searchSpeed);
  video.play().catch(() => {});
  setTransport('ff');
}

function rewind() {
  if (!isVideo()) return;
  if (state.transport === 'rew') return pause();
  video.pause();
  video.playbackRate = 1;
  setTransport('rew');
}

function step(dir) {
  if (!isVideo()) return;
  video.pause();
  setTransport('pause');
  video.currentTime = Math.min(video.duration || 0, Math.max(0, video.currentTime + dir / mediaFps()));
}

function seek(t) {
  if (!isVideo()) return;
  video.currentTime = Math.min(video.duration || 0, Math.max(0, t));
  pipe.resetHistory();
}

function waitFor(target, ok, bad) {
  return new Promise((resolve, reject) => {
    const a = () => {
      cleanup();
      resolve();
    };
    const b = () => {
      cleanup();
      reject(new Error('unsupported'));
    };
    const cleanup = () => {
      target.removeEventListener(ok, a);
      if (bad) target.removeEventListener(bad, b);
    };
    target.addEventListener(ok, a);
    if (bad) target.addEventListener(bad, b);
  });
}

async function loadFile(path, { autoplay = true } = {}) {
  let info;
  try {
    info = await api.loadMedia(path);
  } catch (e) {
    toast(`Could not read that file: ${e.message}`);
    return false;
  }
  if (!info.isImage && !info.width) {
    toast('That file has no video track. Open a video or an image.');
    return false;
  }
  state.hits = [];
  state.transient = [];
  video.pause();
  if (info.isImage) {
    const img = new Image();
    img.src = info.url;
    try {
      await img.decode();
    } catch {
      toast('That image could not be decoded.');
      return false;
    }
    video.removeAttribute('src');
    video.load();
    state.image = img;
    state.imageStart = performance.now();
    state.media = info;
    pipe.setSourceElement(img, img.naturalWidth, img.naturalHeight);
    info.width = img.naturalWidth;
    info.height = img.naturalHeight;
    setTransport('play');
  } else {
    state.image = null;
    video.src = info.url;
    try {
      await waitFor(video, 'loadeddata', 'error');
    } catch {
      showNote('This format does not play directly. Making a preview copy...');
      try {
        video.src = await api.makeProxy(path);
        await waitFor(video, 'loadeddata', 'error');
        info.proxy = true;
      } catch (e2) {
        hideNote();
        toast(`Could not play that file. ${e2.message || ''}`);
        return false;
      }
      hideNote();
    }
    state.media = info;
    if (!info.duration) info.duration = video.duration;
    state.needsUpload = true;
    if (autoplay) play();
    else setTransport('pause');
  }
  pipe.resetHistory();
  powerOn();
  $('emptyState').hidden = true;
  $('fileName').textContent = info.name;
  $('tapeLabel').title = info.path;
  refreshFileMeta();
  if (wantsGrid()) analyzeGrid();
  refreshMarks();
  refreshHits();
  persistSoon();
  return true;
}

function refreshFileMeta() {
  const info = state.media;
  if (!info) return;
  const meta = [];
  if (info.width) meta.push(`${info.width}×${info.height}`);
  if (!info.isImage) meta.push(`${Math.round(info.fps * 100) / 100} fps`, clock(info.duration || 0, (info.duration || 0) >= 3600));
  else meta.push('still image');
  const art = currentArt();
  if (art) meta.push(`art ${art.cols}×${art.rows}`);
  $('fileMeta').textContent = meta.join('   ');
}

/* ---------- pixel art ---------- */

function currentArt() {
  const m = state.media;
  if (!m || !state.values.input.pixelArt) return null;
  return artLayout(state.values, m.grid || null, m.width, m.height);
}

// Reads the current frame and looks for a pixel grid. Videos get a few tries, in case a frame is black.
function analyzeGrid() {
  const m = state.media;
  if (!m || m.grid !== undefined) return;
  const el = m.isImage ? state.image : video;
  const w = m.isImage ? el.naturalWidth : el.videoWidth;
  const h = m.isImage ? el.naturalHeight : el.videoHeight;
  if (!w || !h || (!m.isImage && video.readyState < 2)) return;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(el, 0, 0, w, h);
  let g = null;
  try {
    g = detectGrid(ctx.getImageData(0, 0, w, h).data, w, h);
  } catch {
    g = null;
  }
  m.gridTries = (m.gridTries || 0) + 1;
  m.gridAt = isVideo() ? video.currentTime : 0;
  if (g || m.isImage || m.gridTries >= 8) {
    m.grid = g;
    refreshFileMeta();
    announceGrid();
  }
}

function wantsGrid() {
  const m = state.media;
  return !!(m && state.values.input.pixelArt && state.values.input.pixelRes === 'Auto' && m.grid === undefined);
}

function announceGrid() {
  if (!state.values.input.pixelArt || state.values.input.pixelRes !== 'Auto' || !state.media) return;
  const art = currentArt();
  if (art) toast(`Pixel grid found: ${art.cols} × ${art.rows} art`);
  else toast('No pixel grid found in this picture. Pick the art resolution by hand.');
}

function pixelModeChanged() {
  const on = state.values.input.pixelArt;
  const key = on ? `${state.values.input.pixelRes} ${state.values.input.pixelW} ${state.values.input.pixelH}` : '';
  if (key === state.pixelKey) return;
  state.pixelKey = key;
  refreshFileMeta();
  if (!on || !state.media) return;
  if (wantsGrid()) analyzeGrid();
  else announceGrid();
}

async function openDialog() {
  const path = await api.openDialog();
  if (path) await loadFile(path);
}

function showNote(text) {
  const n = $('stageNote');
  n.textContent = text;
  n.hidden = false;
}
function hideNote() {
  $('stageNote').hidden = true;
}

/* ---------- glitch hits ---------- */

function buildPads() {
  const pads = $('pads');
  GLITCH_TYPES.forEach((g, i) => {
    const b = el('button', 'pad');
    b.type = 'button';
    b.dataset.type = g.id;
    const k = el('kbd', null, String(i + 1));
    b.append(k, document.createTextNode(g.label));
    b.title = `${g.label} (${i + 1})`;
    b.addEventListener('click', () => hit(g.id));
    pads.append(b);
  });
}

function hit(type) {
  if (!state.media) {
    toast('Load a video first, then hit the tape.');
    return;
  }
  const pad = document.querySelector(`.pad[data-type="${type}"]`);
  if (pad) {
    pad.classList.add('is-firing');
    setTimeout(() => pad.classList.remove('is-firing'), 260);
  }
  const t = currentTime();
  const playing = state.transport === 'play';
  if (isVideo()) {
    state.hits.push(manualEvent(type, t));
    state.hits.sort((a, b) => a.t - b.t);
  }
  if (!playing || !isVideo()) state.transient.push(manualEvent(type, performance.now() / 1000));
  refreshHits();
  refreshMarks();
}

function refreshHits() {
  const n = state.hits.length;
  $('hitCount').textContent = n ? `${n} ${n === 1 ? 'hit' : 'hits'} on this tape, included in export` : '';
  $('clearHits').hidden = n === 0;
}

function refreshMarks() {
  const box = $('scrubMarks');
  box.innerHTML = '';
  if (!isVideo()) return;
  const dur = state.media.duration || video.duration || 0;
  if (!dur) return;
  const auto = scheduledEvents(0, dur, state.values.glitch);
  if (auto.length <= 400) {
    for (const e of auto) {
      const m = el('div', 'scrub-mark');
      m.style.left = `${(e.t / dur) * 100}%`;
      box.append(m);
    }
  }
  for (const e of state.hits) {
    const m = el('div', 'scrub-mark is-hit');
    m.style.left = `${(e.t / dur) * 100}%`;
    box.append(m);
  }
}

function mergeGlitch(a, b) {
  const out = { ...a };
  for (const k of Object.keys(b)) {
    if (k === 'rollOffset') out[k] = a[k] + b[k];
    else if (k === 'chewPos') out[k] = b.chew > a.chew ? b[k] : a[k];
    else out[k] = Math.max(a[k], b[k]);
  }
  return out;
}

/* ---------- power ---------- */

function powerOn() {
  state.power = { on: true, at: performance.now() };
}

function togglePower() {
  state.power = { on: !state.power.on, at: performance.now() };
  $('powerBtn').classList.toggle('is-on', !state.power.on);
}

function powerState(now) {
  const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
  const p = (now - state.power.at) / 1000;
  if (state.power.on) {
    if (p >= 0.75) return { x: 1, y: 1, glow: 1 };
    const x = p < 0.18 ? Math.max(0.02, ease(p / 0.18)) : 1;
    const y = p < 0.18 ? 0.006 : Math.max(0.006, ease((p - 0.18) / 0.5));
    return { x, y, glow: 1 + 2.2 * (1 - ease(p / 0.75)) };
  }
  if (p < 0.22) return { x: 1, y: Math.max(0.005, 1 - ease(p / 0.22)), glow: 1 + 2.5 * ease(p / 0.22) };
  if (p < 0.4) return { x: Math.max(0.004, 1 - ease((p - 0.22) / 0.18)), y: 0.005, glow: 3.5 };
  const fade = Math.max(0, 1 - (p - 0.4) / 1.4);
  return { x: 0.004, y: 0.005, glow: 3.5 * fade * fade };
}

/* ---------- rendering ---------- */

function noSignalValues(V) {
  return {
    ...V,
    rf: { ...V.rf, enabled: true, staticMix: 100, signal: 100, ghost: 0 },
    deck: { ...V.deck, enabled: false },
    glitch: { ...V.glitch, enabled: false },
    tracking: { ...V.tracking, vRoll: 0 },
  };
}

function resizeCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(16, Math.round(stage.clientWidth * dpr));
  const h = Math.max(16, Math.round(stage.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

let lastNow = performance.now();
let uiTick = 0;

function frameState(now, outW, outH, advance) {
  const vt = currentTime();
  const media = state.media;
  const V = media ? state.values : noSignalValues(state.values);
  const playing = state.transport === 'play' || state.transport === 'ff' || state.transport === 'rew';
  const animate = !media || V.noise.animatePaused || !V.noise.enabled;
  const fps = mediaFps();
  const noiseTime = playing || !animate ? vt : now / 1000;
  let g = glitchState(vt, media && isVideo() ? V.glitch : { ...V.glitch, enabled: media ? V.glitch.enabled : false }, state.hits);
  if (state.transient.length) g = mergeGlitch(g, glitchState(now / 1000, null, state.transient));
  const vframe = Math.floor(vt * fps + 1e-6);
  const st = {
    transport: state.transport,
    sinceTransport: (now - state.transportAt) / 1000,
    time: vt,
    duration: media ? media.duration || 0 : 0,
    wallTime: now / 1000,
    trackingMeter: V.glitch.enabled && V.glitch.trackingOsd ? trackingMeter(g, vt) : 0,
  };
  const art = currentArt();
  const sig = signalSize(V, art);
  if (osd.update(V, st, Math.round(sig.h * sig.aspect), sig.h)) pipe.setOsd(osd.canvas);
  const u = buildUniforms(V, {
    art,
    time: vt,
    noiseTime,
    frame: Math.floor(noiseTime * fps + 1e-6),
    field: vframe & 1,
    dt: Math.min(0.1, (now - lastNow) / 1000) || 1 / 60,
    transport: state.transport,
    glitch: g,
    outW,
    outH,
    split: state.compare && media ? state.split : -1,
    power: powerState(now),
    osd: osd.visible,
    advance,
  });
  return { u, g, vt };
}

function uploadSource(force) {
  if (isVideo() && video.readyState >= 2 && (force || state.needsUpload || !video.paused)) {
    pipe.setSourceElement(video, video.videoWidth, video.videoHeight);
    state.needsUpload = false;
  }
}

function loop(now) {
  requestAnimationFrame(loop);
  if (state.exporting) return;
  const dt = Math.min(0.1, (now - lastNow) / 1000);

  if (state.transport === 'rew' && isVideo()) {
    const t = video.currentTime - dt * state.values.deck.searchSpeed;
    if (t <= 0) {
      video.currentTime = 0;
      setTransport('stop');
    } else video.currentTime = t;
  }
  if (isVideo() && video.ended && state.transport !== 'stop') setTransport('stop');
  if (wantsGrid() && isVideo() && Math.abs(video.currentTime - (state.media.gridAt ?? -9)) > 1.5) analyzeGrid();

  state.transient = state.transient.filter((e) => now / 1000 < e.t + e.dur + 0.1);

  uploadSource(false);

  resizeCanvas();
  const { u, g, vt } = frameState(now, canvas.width, canvas.height, true);
  pipe.render(u, canvas.width, canvas.height, false);
  lastNow = now;

  if (audio) {
    audio.tick(vt, g, state.transport, isVideo() && !video.paused);
    audio.setOutput(state.muted || !state.power.on ? 0 : state.volume);
  }

  if (++uiTick % 3 === 0) updateDeckUi(vt);
}

function updateDeckUi(vt) {
  const box = document.querySelector('.counter');
  if (!state.media) {
    counter.set('12:00');
    box.classList.add('is-blinking');
  } else {
    box.classList.remove('is-blinking');
    counter.set(clock(vt).padStart(7, ' '));
  }
  if (isVideo()) {
    const dur = state.media.duration || video.duration || 1;
    const f = Math.min(1, vt / dur);
    $('scrubFill').style.width = `${f * 100}%`;
    $('scrubHead').style.left = `${f * 100}%`;
  } else {
    $('scrubFill').style.width = '0%';
    $('scrubHead').style.left = '0%';
  }
}

/* ---------- scrubber, split, stage ---------- */

function bindScrub() {
  const track = $('scrubTrack');
  const scrub = $('scrub');
  const tip = $('scrubTip');
  const tAt = (x) => {
    const r = track.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (x - r.left) / r.width));
    return f * (state.media && state.media.duration ? state.media.duration : video.duration || 0);
  };
  let dragging = false;
  let wasPlaying = false;
  scrub.addEventListener('pointerdown', (e) => {
    if (!isVideo()) return;
    dragging = true;
    wasPlaying = !video.paused && state.transport === 'play';
    video.pause();
    scrub.setPointerCapture(e.pointerId);
    seek(tAt(e.clientX));
  });
  scrub.addEventListener('pointermove', (e) => {
    if (!isVideo()) return;
    const r = track.getBoundingClientRect();
    tip.hidden = false;
    tip.style.left = `${Math.min(r.width, Math.max(0, e.clientX - r.left))}px`;
    tip.textContent = clock(tAt(e.clientX));
    if (dragging) seek(tAt(e.clientX));
  });
  scrub.addEventListener('pointerleave', () => {
    tip.hidden = true;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if (wasPlaying) play();
    else setTransport('pause');
  };
  scrub.addEventListener('pointerup', end);
  scrub.addEventListener('pointercancel', end);
}

function bindSplit() {
  const split = $('split');
  const place = () => {
    split.style.left = `${state.split * 100}%`;
  };
  place();
  let drag = false;
  split.addEventListener('pointerdown', (e) => {
    drag = true;
    split.setPointerCapture(e.pointerId);
  });
  split.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = stage.getBoundingClientRect();
    state.split = Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width));
    place();
  });
  split.addEventListener('pointerup', () => {
    drag = false;
  });
}

function toggleCompare() {
  state.compare = !state.compare;
  $('split').hidden = !state.compare;
  $('compareBtn').classList.toggle('is-on', state.compare);
}

let cursorTimer = 0;
function toggleTv(force) {
  const on = force ?? !document.body.classList.contains('tv-mode');
  document.body.classList.toggle('tv-mode', on);
  if (on) {
    document.documentElement.requestFullscreen().catch(() => {});
    toast('Full screen. Press F or Esc to return.');
  } else if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}

/* ---------- snapshot ---------- */

function outputSizeFor(V, height = 1080) {
  const { aspect } = signalSize(V);
  return [Math.round((height * aspect) / 2) * 2, height];
}

async function renderPng(w, h) {
  uploadSource(true);
  const now = performance.now();
  const { u } = frameState(now, w, h, false);
  u.crt.uPowerX = 1;
  u.crt.uPowerY = 1;
  u.crt.uPowerGlow = 1;
  u.crt.uSplit = -1;
  pipe.render(u, w, h, true);
  const px = pipe.readOutput();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const row = w * 4;
  for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  ctx.putImageData(img, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function snapshot() {
  if (!state.media) return toast('Load something first.');
  const [w, h] = outputSizeFor(state.values);
  const data = await renderPng(w, h);
  const name = `${fileStem(state.media.name)} ${clock(currentTime()).replace(/:/g, '-')}`;
  const saved = await api.saveSnapshot({ data, suggested: name });
  if (saved) toast('Frame saved', { label: 'Show', run: () => api.reveal(saved) });
}

/* ---------- export ---------- */

let exportCancelled = false;

function exportSizes(aspect) {
  return aspect > 1.5
    ? [['854 × 480', 854, 480], ['1280 × 720', 1280, 720], ['1920 × 1080', 1920, 1080], ['3840 × 2160', 3840, 2160]]
    : [['640 × 480', 640, 480], ['960 × 720', 960, 720], ['1440 × 1080', 1440, 1080], ['1920 × 1080 wide', 1920, 1080], ['2880 × 2160', 2880, 2160]];
}

function openExport() {
  if (!state.media) return toast('Load a video or image first.');
  if (state.exporting) return;
  pause();
  const { aspect } = signalSize(state.values);
  const sizes = exportSizes(aspect);
  const form = $('exportForm');
  form.innerHTML = '';
  const dur = state.media.isImage ? 10 : state.media.duration || video.duration || 0;
  const opts = {
    format: 'MP4',
    size: sizes[2][0],
    quality: 'High',
    start: '0:00:00',
    end: clock(dur),
    seconds: 10,
    audio: true,
  };
  const add = (p, key) => {
    const c = buildControl(p, opts[key], (v) => {
      opts[key] = v;
    });
    form.append(c.el);
    return c;
  };
  add({ id: 'format', label: 'Format', type: 'select', options: ['MP4', 'ProRes', 'WebM'], def: 'MP4', hint: 'MP4 plays anywhere. ProRes is for editing. WebM is for the web.' }, 'format');
  add({ id: 'size', label: 'Size', type: 'select', options: sizes.map((s) => s[0]), def: sizes[2][0], hint: 'The phosphor mask needs 1080 lines or more to show clearly.' }, 'size');
  add({ id: 'quality', label: 'Quality', type: 'select', options: ['Best', 'High', 'Compact'], def: 'High' }, 'quality');
  if (state.media.isImage) {
    add({ id: 'seconds', label: 'Length', type: 'range', min: 1, max: 120, step: 1, def: 10, unit: 's' }, 'seconds');
  } else {
    const row = el('div', 'row2');
    const a = buildControl({ id: 'start', label: 'Start at', type: 'text', def: opts.start }, opts.start, (v) => (opts.start = v));
    const b = buildControl({ id: 'end', label: 'End at', type: 'text', def: opts.end }, opts.end, (v) => (opts.end = v));
    row.append(a.el, b.el);
    form.append(row);
  }
  add({ id: 'audio', label: 'Include audio', type: 'toggle', def: true }, 'audio');

  const foot = $('exportFoot');
  foot.innerHTML = '';
  const note = el('span', 'foot-note', `${Math.round(mediaFps() * 1000) / 1000} fps, set under Input. Hits and glitch events are included.`);
  const cancel = el('button', 'btn btn-quiet', 'Cancel');
  cancel.type = 'button';
  cancel.onclick = closeExport;
  const go = el('button', 'btn btn-primary', 'Choose where to save');
  go.type = 'button';
  go.onclick = () => startExport(opts, sizes);
  foot.append(note, cancel, go);
  $('exportProgress').hidden = true;
  form.hidden = false;
  $('exportModal').hidden = false;
  $('exportClose').onclick = closeExport;
}

function closeExport() {
  if (state.exporting) return;
  $('exportModal').hidden = true;
}

async function startExport(opts, sizes) {
  const size = sizes.find((s) => s[0] === opts.size) || sizes[2];
  const fmt = opts.format === 'ProRes' ? 'prores' : opts.format === 'WebM' ? 'webm' : 'mp4';
  let start = 0;
  let duration;
  if (state.media.isImage) {
    duration = opts.seconds;
  } else {
    const total = state.media.duration || video.duration;
    start = Math.max(0, parseClock(opts.start) ?? 0);
    const end = Math.min(total, parseClock(opts.end) ?? total);
    duration = end - start;
    if (!(duration > 0.05)) return toast('The end time has to be after the start time.');
  }
  const output = await api.pickExportPath({ suggested: `${fileStem(state.media.name)} (${state.preset.name})`, format: fmt });
  if (!output) return;

  state.exporting = true;
  exportCancelled = false;
  $('exportForm').hidden = true;
  $('exportProgress').hidden = false;
  const foot = $('exportFoot');
  foot.innerHTML = '';
  const cancel = el('button', 'btn', 'Stop export');
  cancel.type = 'button';
  cancel.onclick = () => {
    exportCancelled = true;
    cancel.disabled = true;
    cancel.textContent = 'Stopping';
  };
  foot.append(cancel);
  if (audio) audio.setOutput(0);

  const prev = $('exportPreview');
  const pctx = prev.getContext('2d');
  let previewCanvas = null;
  const t0 = performance.now();
  try {
    const saved = await runExport({
      media: state.media,
      values: clone(state.values),
      manual: clone(state.hits),
      settings: { fps: mediaFps(), start, duration, outW: size[1], outH: size[2], format: fmt, crf: { Best: 12, High: 16, Compact: 22 }[opts.quality], audio: opts.audio, output },
      isCancelled: () => exportCancelled,
      onProgress: (p) => {
        let f = 0;
        if (p.phase === 'audio') {
          $('progPhase').textContent = 'Processing audio';
          f = (p.done / p.total) * 0.1;
          $('progDetail').textContent = `${clock(p.done)} of ${clock(p.total)}`;
        } else if (p.phase === 'video') {
          $('progPhase').textContent = 'Rendering video';
          f = 0.1 + (p.done / p.total) * 0.88;
          const left = (p.total - p.done) / Math.max(p.fps, 0.1);
          $('progDetail').textContent = `Frame ${p.done} of ${p.total}   ${p.fps.toFixed(1)} fps   about ${clock(left, left >= 3600)} left`;
        } else {
          $('progPhase').textContent = 'Finishing the file';
          f = 0.99;
        }
        $('progFill').style.width = `${(f * 100).toFixed(1)}%`;
      },
      onPreview: (buf, w, h) => {
        if (!previewCanvas || previewCanvas.width !== w) {
          previewCanvas = document.createElement('canvas');
          previewCanvas.width = w;
          previewCanvas.height = h;
        }
        const ctx = previewCanvas.getContext('2d');
        const img = ctx.createImageData(w, h);
        const row = w * 4;
        for (let y = 0; y < h; y++) img.data.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);
        ctx.putImageData(img, 0, 0);
        const pw = prev.width;
        const ph = prev.height;
        const s = Math.min(pw / w, ph / h);
        pctx.fillStyle = '#000';
        pctx.fillRect(0, 0, pw, ph);
        pctx.drawImage(previewCanvas, (pw - w * s) / 2, (ph - h * s) / 2, w * s, h * s);
      },
    });
    const secs = (performance.now() - t0) / 1000;
    $('progPhase').textContent = 'Export finished';
    $('progFill').style.width = '100%';
    $('progDetail').textContent = `${saved}   took ${clock(secs, secs >= 3600)}`;
    foot.innerHTML = '';
    const show = el('button', 'btn', 'Show in folder');
    show.type = 'button';
    show.onclick = () => api.reveal(saved);
    const done = el('button', 'btn btn-primary', 'Done');
    done.type = 'button';
    done.onclick = () => {
      $('exportModal').hidden = true;
    };
    foot.append(show, done);
  } catch (e) {
    foot.innerHTML = '';
    const close = el('button', 'btn btn-primary', 'Close');
    close.type = 'button';
    close.onclick = () => {
      $('exportModal').hidden = true;
    };
    foot.append(close);
    if (e instanceof ExportCancelled) {
      $('progPhase').textContent = 'Export stopped';
      $('progDetail').textContent = 'The unfinished file was removed.';
    } else {
      $('progPhase').textContent = 'Export failed';
      $('progDetail').textContent = e.message || String(e);
    }
  } finally {
    state.exporting = false;
    pipe.resetHistory();
  }
}

/* ---------- input bindings ---------- */

function bindUi() {
  $('openBtn').onclick = openDialog;
  $('emptyOpenBtn').onclick = openDialog;
  $('exportBtn').onclick = openExport;
  $('playBtn').onclick = togglePlay;
  $('stopBtn').onclick = stop;
  $('ffBtn').onclick = fastForward;
  $('rewBtn').onclick = rewind;
  $('prevBtn').onclick = () => step(-1);
  $('nextBtn').onclick = () => step(1);
  $('compareBtn').onclick = toggleCompare;
  $('shotBtn').onclick = snapshot;
  $('powerBtn').onclick = togglePower;
  $('tvBtn').onclick = () => toggleTv();
  $('clearHits').onclick = () => {
    state.hits = [];
    refreshHits();
    refreshMarks();
    toast('Hits cleared');
  };
  const vol = $('volRange');
  vol.value = Math.round(state.volume * 100);
  vol.oninput = () => {
    state.volume = vol.value / 100;
    if (state.muted && state.volume > 0) setMuted(false);
    persistSoon();
  };
  $('muteBtn').onclick = () => setMuted(!state.muted);
  setMuted(state.muted);

  $('presetBtn').onclick = (e) => {
    e.stopPropagation();
    if ($('presetMenu').hidden) openMenu();
    else closeMenu();
  };
  document.addEventListener('pointerdown', (e) => {
    if (!$('presetPicker').contains(e.target)) closeMenu();
  });

  const search = $('searchInput');
  search.addEventListener('input', () => {
    state.search = search.value;
    refreshRack();
    renderInspector();
  });
  search.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      search.value = '';
      state.search = '';
      refreshRack();
      renderInspector();
      search.blur();
    }
  });

  video.addEventListener('seeked', () => {
    state.needsUpload = true;
  });
  video.addEventListener('loadeddata', () => {
    state.needsUpload = true;
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    $('dropVeil').hidden = false;
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('dropVeil').hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('dropVeil').hidden = true;
    const f = e.dataTransfer.files[0];
    if (!f) return;
    const path = api.pathForFile(f);
    if (path) await loadFile(path);
  });

  window.addEventListener('mousemove', () => {
    if (!document.body.classList.contains('tv-mode')) return;
    document.body.classList.add('show-cursor');
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => document.body.classList.remove('show-cursor'), 1800);
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) document.body.classList.remove('tv-mode');
  });

  document.addEventListener('keydown', onKey);
}

function setMuted(m) {
  state.muted = m;
  $('volIcon').innerHTML = `<use href="#i-${m ? 'mute' : 'vol'}"/>`;
  $('muteBtn').classList.toggle('is-on', m);
  persistSoon();
}

function onKey(e) {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (!$('exportModal').hidden || !$('nameModal').hidden) {
    if (e.key === 'Escape') {
      closeExport();
      $('nameModal').hidden = true;
    }
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === 'o') return e.preventDefault(), openDialog();
  if (ctrl && k === 'e') return e.preventDefault(), openExport();
  if (ctrl && k === 's') return e.preventDefault(), askName();
  if (ctrl && k === 'z' && !e.shiftKey) return e.preventDefault(), undo();
  if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) return e.preventDefault(), redo();
  if (ctrl && k === 'f') return e.preventDefault(), $('searchInput').focus();
  if (ctrl) return;
  if (e.target && e.target.classList && e.target.classList.contains('slider') && e.key.startsWith('Arrow')) return;
  if (e.key === ' ') return e.preventDefault(), togglePlay();
  if (k === 'k') return pause();
  if (k === 'j') return rewind();
  if (k === 'l') return fastForward();
  if (e.key === ',') return step(-1);
  if (e.key === '.') return step(1);
  if (e.key === 'ArrowLeft') return e.preventDefault(), seek(currentTime() - (e.shiftKey ? 30 : 5));
  if (e.key === 'ArrowRight') return e.preventDefault(), seek(currentTime() + (e.shiftKey ? 30 : 5));
  if (e.key === 'Home') return stop();
  if (k === 'c') return toggleCompare();
  if (k === 'f') return toggleTv();
  if (e.key === 'Escape' && document.body.classList.contains('tv-mode')) return toggleTv(false);
  if (k === 's') return snapshot();
  if (k === 'm') return setMuted(!state.muted);
  if (k === 'p') return togglePower();
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= GLITCH_TYPES.length) return hit(GLITCH_TYPES[n - 1].id);
}

/* ---------- headless frame capture (used for testing looks from the command line) ---------- */

async function runShot(cfg) {
  state.muted = true;
  if (cfg.preset) {
    const p = BUILTIN_PRESETS.find((x) => x.name.toLowerCase() === cfg.preset.toLowerCase());
    if (p) applyPreset(p.name, p.values);
  } else {
    setValues(defaultValues());
  }
  if (cfg.set) {
    for (const pair of cfg.set.split(',')) {
      const [path, raw] = pair.split('=');
      if (!path || raw === undefined) continue;
      const [mid, pid] = path.trim().split('.');
      if (!state.values[mid]) continue;
      const cur = state.values[mid][pid];
      let v = raw.trim();
      if (typeof cur === 'number') v = parseFloat(v);
      else if (typeof cur === 'boolean') v = v === 'true' || v === '1';
      else if (Array.isArray(cur)) v = v.split('|');
      state.values[mid][pid] = v;
    }
    valuesChanged({ rebuild: true });
  }
  if (cfg.file) {
    const ok = await loadFile(cfg.file, { autoplay: false });
    if (!ok) return api.shotDone('load failed');
    state.power = { on: true, at: -1e9 };
    if (!state.media.isImage) {
      video.currentTime = Math.max(0, cfg.at - 0.25);
      await waitFor(video, 'seeked');
      await video.play().catch(() => {});
      setTransport('play');
      await new Promise((r) => setTimeout(r, 250));
      video.pause();
      state.transport = 'play';
      state.transportAt = -1e9;
      osd.key = '';
      await new Promise((r) => setTimeout(r, 150));
    }
    if (wantsGrid()) analyzeGrid();
    if (state.media.grid === undefined && state.values.input.pixelArt) state.media.grid = null;
  }
  if (cfg.select) {
    state.selected = cfg.select;
    renderInspector();
    refreshRack();
  }
  if (cfg.exportTo) {
    const t0 = performance.now();
    let last = null;
    try {
      const [ew, eh] = cfg.size.split('x').map((x) => parseInt(x, 10));
      const out = await runExport({
        media: state.media,
        values: clone(state.values),
        manual: [],
        settings: { fps: mediaFps(), start: cfg.at, duration: cfg.dur, outW: ew, outH: eh, format: cfg.format, crf: 16, audio: true, output: cfg.exportTo },
        isCancelled: () => false,
        onProgress: (p) => {
          last = p;
        },
      });
      return api.shotDone(`exported ${out} in ${((performance.now() - t0) / 1000).toFixed(1)}s, ${last && last.fps ? last.fps.toFixed(1) : '?'} fps`);
    } catch (e) {
      return api.shotDone(`export failed: ${e.message}`);
    }
  }
  if (cfg.play > 0) {
    // Hidden benchmark of the live preview: full frame work per iteration, GPU flushed.
    video.currentTime = cfg.at;
    await waitFor(video, 'seeked');
    play();
    let vframes = 0;
    const onVf = () => {
      vframes++;
      video.requestVideoFrameCallback(onVf);
    };
    video.requestVideoFrameCallback(onVf);
    const gl = pipe.gl;
    const px = new Uint8Array(4);
    const times = [];
    const t0 = performance.now();
    while (performance.now() - t0 < cfg.play * 1000) {
      const a = performance.now();
      uploadSource(true);
      resizeCanvas();
      const { u } = frameState(a, canvas.width, canvas.height, true);
      pipe.render(u, canvas.width, canvas.height, false);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - a);
      await new Promise((r) => setTimeout(r, 0));
    }
    const secs = (performance.now() - t0) / 1000;
    times.sort((x, y) => x - y);
    const avg = times.reduce((x, y) => x + y, 0) / times.length;
    const p95 = times[Math.floor(times.length * 0.95)];
    const msg = `frame work avg ${avg.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (${(1000 / avg).toFixed(0)} fps possible), video decoded ${(vframes / secs).toFixed(1)} fps, canvas ${canvas.width}x${canvas.height}`;
    return api.shotDone(msg);
  }
  const [w, h] = cfg.size.split('x').map((x) => parseInt(x, 10));
  await new Promise((r) => setTimeout(r, 200));
  const png = await renderPng(w, h);
  await api.shotWrite({ file: cfg.out, data: png });
  await api.shotDone(`wrote ${cfg.out}`);
}

/* ---------- start ---------- */

async function main() {
  try {
    pipe = new Pipeline(canvas);
  } catch (e) {
    $('emptyState').querySelector('.empty-title').textContent = 'Graphics are not available';
    $('emptyState').querySelector('.empty-body').textContent = e.message;
    return;
  }
  const lastFile = restore();
  state.committed = clone(state.values);
  buildRack();
  renderInspector();
  buildPads();
  bindUi();
  bindScrub();
  bindSplit();
  refreshPresetLabel();
  setTransport('stop');
  await loadUserPresets();

  const shot = await api.shotConfig();
  if (shot) {
    video.muted = true;
  } else {
    try {
      audio = new LiveAudio(video);
      audio.configure(state.values);
    } catch {
      audio = null;
    }
  }

  const ro = new ResizeObserver(() => resizeCanvas());
  ro.observe(stage);
  requestAnimationFrame(loop);

  if (shot) {
    runShot(shot).catch((e) => api.shotDone(`shot failed: ${e.message}`));
    return;
  }
  if (lastFile) {
    const ok = await loadFile(lastFile, { autoplay: false });
    if (!ok) $('emptyState').hidden = false;
  }
}

main();
