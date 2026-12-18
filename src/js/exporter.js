import { Pipeline } from './pipeline.js';
import { buildUniforms, signalSize } from './fx.js';
import { glitchState, trackingMeter } from './glitch.js';
import { renderChunk, silence, SAMPLE_RATE } from './audio.js';
import { Osd } from './osd.js';
import { artLayout } from './pixelgrid.js';

export class ExportCancelled extends Error {}

const AUDIO_CHUNK = 30;

export async function runExport({ media, values, manual, settings, onProgress, onPreview, isCancelled }) {
  const api = window.tapehead;
  const { fps, start, duration, outW, outH } = settings;
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const srcW = media.width || 1280;
  const srcH = media.height || 720;
  const art = artLayout(values, media.grid || null, srcW, srcH);
  let decH = Math.min(srcH, art ? 1080 : 720);
  decH -= decH % 2;
  const decW = Math.max(2, Math.round((srcW * decH) / srcH / 2) * 2);
  const withAudio = settings.audio && (media.hasAudio || values.audio.enabled);
  const glitchCfg = { ...values.glitch };
  const glitchAt = (t) => glitchState(t, glitchCfg, manual);
  const check = () => {
    if (isCancelled()) throw new ExportCancelled();
  };

  await api.exportBegin({
    input: media.path,
    output: settings.output,
    isImage: media.isImage,
    start,
    duration,
    fps,
    decW,
    decH,
    pixel: !!art,
    outW,
    outH,
    format: settings.format,
    crf: settings.crf,
    withAudio,
  });

  try {
    if (withAudio) {
      for (let t0 = start; t0 < start + duration - 1e-6; t0 += AUDIO_CHUNK) {
        check();
        const len = Math.min(AUDIO_CHUNK, start + duration - t0);
        const pad = Math.min(0.25, t0);
        const want = Math.round((len + pad) * SAMPLE_RATE) * 2;
        let pcm = silence(len + pad);
        if (media.hasAudio) {
          const bytes = await api.extractAudio({ file: media.path, start: t0 - pad, duration: len + pad });
          const copy = new Float32Array(bytes.slice().buffer);
          pcm = new Float32Array(want);
          pcm.set(copy.subarray(0, Math.min(want, copy.length)));
        }
        const out = await renderChunk({ pcm, t0, pad, V: values, glitchAt });
        await api.exportAudioChunk(new Uint8Array(out.buffer));
        onProgress({ phase: 'audio', done: t0 - start + len, total: duration });
      }
    }

    check();
    await api.exportStartVideo();

    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const pipe = new Pipeline(canvas);
    const osd = new Osd();
    const { h: SH, aspect } = signalSize(values, art);
    const osdW = Math.round(SH * aspect);
    const outBuf = new Uint8Array(outW * outH * 4);
    const t0 = performance.now();

    try {
      for (let i = 0; i < totalFrames; i++) {
        check();
        const frame = await api.exportReadFrame();
        if (!frame) break;
        pipe.setSourcePixels(frame, decW, decH);
        const t = start + i / fps;
        const g = glitchAt(t);
        const fIdx = Math.floor(t * fps + 1e-6);
        const st = {
          transport: 'play',
          sinceTransport: i / fps,
          time: t,
          duration: media.duration || duration,
          wallTime: t,
          trackingMeter: values.glitch.trackingOsd ? trackingMeter(g, t) : 0,
        };
        if (osd.update(values, st, osdW, SH)) pipe.setOsd(osd.canvas);
        const u = buildUniforms(values, {
          art,
          time: t,
          noiseTime: t,
          frame: fIdx,
          field: fIdx & 1,
          dt: 1 / fps,
          transport: 'play',
          glitch: g,
          outW,
          outH,
          split: -1,
          power: null,
          osd: osd.visible,
          advance: true,
        });
        pipe.render(u, outW, outH, true);
        pipe.readOutput(outBuf);
        await api.exportWriteFrame(outBuf);
        const elapsed = (performance.now() - t0) / 1000;
        onProgress({ phase: 'video', done: i + 1, total: totalFrames, fps: (i + 1) / Math.max(elapsed, 0.001) });
        if (onPreview && i % 6 === 0) onPreview(outBuf, outW, outH);
      }
    } finally {
      pipe.dispose();
    }

    check();
    onProgress({ phase: 'finish', done: 1, total: 1 });
    const res = await api.exportFinish();
    if (!res.ok) throw new Error(res.error || 'The encoder stopped with an error.');
    return res.output;
  } catch (err) {
    await api.exportCancel();
    throw err;
  }
}
