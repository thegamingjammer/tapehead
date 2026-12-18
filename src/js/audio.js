// Tape audio. The same chain runs live (WebAudio on the playing video) and offline (export),
// with every time-varying value computed from absolute video time so chunks join cleanly.
import { hash3 } from './glitch.js';

const SR = 48000;

// Tape saturation: unity gain for quiet signals, peaks rounded off. Never louder than the source.
function curveFor(drive) {
  const k = 1 + drive * 5;
  const n = 2048;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / k;
  }
  return c;
}

export function audioSettings(V) {
  const a = V.audio;
  const on = a.enabled;
  const noiseOn = V.noise.enabled;
  return {
    on,
    volume: a.volume / 100,
    hiss: on ? Math.pow(a.hiss / 100, 2) * 0.1 : 0,
    wowDepth: on ? (a.wow / 100) * 0.0035 : 0,
    flutterDepth: on ? (a.flutter / 100) * 0.00022 : 0,
    lowpass: on ? 18000 * Math.pow(2500 / 18000, a.tone / 100) : 22000,
    highpass: on ? 20 * Math.pow(20, a.bass / 100) : 10,
    hum: on ? Math.pow(a.hum / 100, 2) * 0.12 : 0,
    humFreq: a.humFreq === '50 Hz' ? 50 : 60,
    drive: on ? a.drive / 100 : 0,
    mono: on && a.mono,
    dropDips: on ? a.dropDips / 100 : 0,
    glitchStatic: on ? a.glitchStatic / 100 : 0,
    dropRate: noiseOn ? V.noise.dropouts / 100 : 0,
    lossStyle: V.rf.enabled ? V.rf.lossStyle : 'Static',
    seed: V.glitch.seed | 0,
  };
}

// Program-audio gain at time t: short dips where the tape loses contact, silence on signal loss.
export function dipAt(t, A, g, transport) {
  if (!A.on) return 1;
  let d = 1;
  const slot = Math.floor(t * 25);
  if (hash3(A.seed, slot, 91) < A.dropRate * 0.06) d *= 1 - 0.7 * A.dropDips;
  d *= 1 - A.dropDips * Math.min(1, g.dropout * 0.9 + g.clog * 0.7 + g.chew * 0.3);
  if (g.loss > 0 && A.lossStyle !== 'Static') d *= 1 - Math.min(1, g.loss * 1.5);
  if (transport === 'ff' || transport === 'rew') d = 0;
  return Math.max(0, d);
}

export function staticAt(A, g, transport) {
  if (!A.on) return 0;
  let s = g.tracking * 0.45 + g.clog * 0.7 + g.chew * 0.3 + g.dropout * 0.2;
  if (A.lossStyle === 'Static') s += g.loss * 1.2;
  if (transport === 'ff' || transport === 'rew') s += 0.25;
  return Math.min(1.2, s) * A.glitchStatic * 0.11;
}

export function delayAt(t, A, g) {
  const wow = A.wowDepth * (Math.sin(2 * Math.PI * 0.55 * t) + 0.5 * Math.sin(2 * Math.PI * 0.31 * t + 1.7));
  const flutter = A.flutterDepth * (Math.sin(2 * Math.PI * 7.8 * t) + 0.4 * Math.sin(2 * Math.PI * 12.3 * t + 0.6));
  const chew = g.chew * 0.006 * Math.sin(2 * Math.PI * 2.6 * t);
  return 0.012 + wow + flutter + chew;
}

function buildChain(ctx, A) {
  const n = {};
  n.input = ctx.createGain();
  n.monoSum = ctx.createGain();
  n.monoSum.channelCount = 1;
  n.monoSum.channelCountMode = 'explicit';
  n.monoSum.channelInterpretation = 'speakers';
  n.monoGain = ctx.createGain();
  n.stereoGain = ctx.createGain();
  n.delay = ctx.createDelay(0.1);
  n.delay.delayTime.value = 0.012;
  n.dip = ctx.createGain();
  n.sum = ctx.createGain();
  n.hp = ctx.createBiquadFilter();
  n.hp.type = 'highpass';
  n.hp.Q.value = 0.7;
  n.lp = ctx.createBiquadFilter();
  n.lp.type = 'lowpass';
  n.lp.Q.value = 0.6;
  n.lp2 = ctx.createBiquadFilter();
  n.lp2.type = 'lowpass';
  n.lp2.Q.value = 0.5;
  n.shaper = ctx.createWaveShaper();
  n.shaper.oversample = '2x';
  n.wet = ctx.createGain();
  n.dry = ctx.createGain();
  n.master = ctx.createGain();
  n.humGain = ctx.createGain();
  // Safety limiter so static bursts and hum can never clip.
  n.limiter = ctx.createDynamicsCompressor();
  n.limiter.threshold.value = -6;
  n.limiter.knee.value = 3;
  n.limiter.ratio.value = 20;
  n.limiter.attack.value = 0.002;
  n.limiter.release.value = 0.12;
  // The compressor adds its own makeup gain (about +3.4 dB here); take it back out.
  n.trim = ctx.createGain();
  n.trim.gain.value = 0.68;

  n.input.connect(n.monoSum).connect(n.monoGain).connect(n.delay);
  n.input.connect(n.stereoGain).connect(n.delay);
  n.delay.connect(n.dip).connect(n.sum);
  n.sum.connect(n.hp).connect(n.lp).connect(n.lp2).connect(n.shaper).connect(n.wet).connect(n.master);
  n.input.connect(n.dry).connect(n.master);
  n.humGain.connect(n.master);
  n.master.connect(n.limiter).connect(n.trim);
  applyStatic(n, A);
  return n;
}

function applyStatic(n, A) {
  n.monoGain.gain.value = A.mono ? 1 : 0;
  n.stereoGain.gain.value = A.mono ? 0 : 1;
  n.hp.frequency.value = A.highpass;
  n.lp.frequency.value = A.lowpass;
  n.lp2.frequency.value = Math.min(22000, A.lowpass * 1.4);
  n.shaper.curve = curveFor(A.drive);
  n.wet.gain.value = A.on ? 1 : 0;
  n.dry.gain.value = A.on ? 0 : 1;
  n.master.gain.value = A.volume;
}

function noiseBuffer(ctx, seconds, seed) {
  const len = Math.floor(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let s = (seed + ch * 7919) >>> 0 || 1;
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < len; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const w = ((s >>> 0) / 4294967296) * 2 - 1;
      b0 = 0.97 * b0 + w * 0.3;
      b1 = 0.6 * b1 + w;
      d[i] = (w * 0.7 + b1 * 0.25 - b0 * 0.15) * 0.6;
    }
  }
  return buf;
}

function humWave(ctx) {
  const real = new Float32Array([0, 1, 0.45, 0.3, 0.12, 0.18, 0.05, 0.08]);
  const imag = new Float32Array(real.length);
  return ctx.createPeriodicWave(real, imag);
}

export class LiveAudio {
  constructor(media) {
    this.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: SR });
    this.src = this.ctx.createMediaElementSource(media);
    this.A = null;
    this.n = null;
  }

  configure(V) {
    const A = audioSettings(V);
    const ctx = this.ctx;
    if (!this.n) {
      this.n = buildChain(ctx, A);
      this.src.connect(this.n.input);
      this.out = ctx.createGain();
      this.out.gain.value = this.outLevel ?? 0;
      this.n.trim.connect(this.out).connect(ctx.destination);
      const nb = noiseBuffer(ctx, 3, 1234);
      this.hissSrc = ctx.createBufferSource();
      this.hissSrc.buffer = nb;
      this.hissSrc.loop = true;
      this.hissGain = ctx.createGain();
      this.hissGain.gain.value = 0;
      this.n.humGain.gain.value = 0;
      this.hissSrc.connect(this.hissGain).connect(this.n.sum);
      this.staticSrc = ctx.createBufferSource();
      this.staticSrc.buffer = noiseBuffer(ctx, 2.3, 999);
      this.staticSrc.loop = true;
      this.staticBand = ctx.createBiquadFilter();
      this.staticBand.type = 'bandpass';
      this.staticBand.frequency.value = 2400;
      this.staticBand.Q.value = 0.35;
      this.staticGain = ctx.createGain();
      this.staticGain.gain.value = 0;
      this.staticSrc.connect(this.staticBand).connect(this.staticGain).connect(this.n.sum);
      this.hum = ctx.createOscillator();
      this.hum.setPeriodicWave(humWave(ctx));
      this.hum.connect(this.n.humGain);
      this.hissSrc.start();
      this.staticSrc.start();
      this.hum.start();
    }
    applyStatic(this.n, A);
    this.hum.frequency.value = A.humFreq;
    this.A = A;
  }

  // Called every animation frame with the current glitch state.
  tick(t, g, transport, playing) {
    if (!this.n || !this.A) return;
    const A = this.A;
    const now = this.ctx.currentTime;
    const live = playing || transport === 'ff' || transport === 'rew';
    this.n.delay.delayTime.setTargetAtTime(delayAt(t, A, g), now, 0.01);
    this.n.dip.gain.setTargetAtTime(dipAt(t, A, g, transport), now, 0.012);
    this.hissGain.gain.setTargetAtTime(live ? A.hiss : 0, now, 0.05);
    this.n.humGain.gain.setTargetAtTime(live ? A.hum : 0, now, 0.05);
    this.staticGain.gain.setTargetAtTime(live ? staticAt(A, g, transport) : 0, now, 0.02);
  }

  resume() {
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // Listening level (the deck's volume knob), separate from the effect's own volume.
  setOutput(level) {
    this.outLevel = level;
    if (this.out) this.out.gain.setTargetAtTime(level, this.ctx.currentTime, 0.02);
  }
}

/**
 * Process one chunk of interleaved stereo float PCM for export.
 * pcm covers [t0 - pad, t1); the returned audio covers [t0, t1).
 */
export async function renderChunk({ pcm, t0, pad, V, glitchAt }) {
  const A = audioSettings(V);
  const frames = Math.floor(pcm.length / 2);
  const outFrames = frames - Math.round(pad * SR);
  if (outFrames <= 0) return new Float32Array(0);
  const ctx = new OfflineAudioContext(2, frames, SR);
  const n = buildChain(ctx, A);
  n.trim.connect(ctx.destination);

  const buf = ctx.createBuffer(2, frames, SR);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  for (let i = 0; i < frames; i++) {
    L[i] = pcm[i * 2];
    R[i] = pcm[i * 2 + 1];
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(n.input);

  // Automation at 1 kHz from absolute time.
  const tStart = t0 - pad;
  const dur = frames / SR;
  const steps = Math.max(2, Math.ceil(dur * 1000));
  const delayC = new Float32Array(steps);
  const dipC = new Float32Array(steps);
  const statC = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = tStart + (i / (steps - 1)) * dur;
    const g = glitchAt(t);
    delayC[i] = delayAt(t, A, g);
    dipC[i] = dipAt(t, A, g, 'play');
    statC[i] = staticAt(A, g, 'play');
  }
  n.delay.delayTime.setValueCurveAtTime(delayC, 0, dur);
  n.dip.gain.setValueCurveAtTime(dipC, 0, dur);

  // Hiss, static and hum are generated from absolute sample time so they stay continuous.
  const extra = ctx.createBuffer(2, frames, SR);
  const humBuf = ctx.createBuffer(2, frames, SR);
  const e0 = extra.getChannelData(0);
  const e1 = extra.getChannelData(1);
  const h0 = humBuf.getChannelData(0);
  const h1 = humBuf.getChannelData(1);
  const firstSample = Math.round(tStart * SR);
  let bp0 = 0;
  let bp1 = 0;
  for (let i = 0; i < frames; i++) {
    const idx = firstSample + i;
    const t = idx / SR;
    const w0 = hash3(idx, 17, A.seed) * 2 - 1;
    const w1 = hash3(idx, 29, A.seed) * 2 - 1;
    const si = Math.min(steps - 1, Math.floor((i / frames) * steps));
    const st = statC[si];
    bp0 = bp0 * 0.55 + w0 * 0.45;
    bp1 = bp1 * 0.55 + w1 * 0.45;
    e0[i] = w0 * A.hiss * 0.6 + (w0 - bp0) * st;
    e1[i] = w1 * A.hiss * 0.6 + (w1 - bp1) * st;
    const ph = 2 * Math.PI * A.humFreq * t;
    const hum = A.hum * (Math.cos(ph) + 0.45 * Math.cos(2 * ph) + 0.3 * Math.cos(3 * ph) + 0.12 * Math.cos(4 * ph) + 0.18 * Math.cos(5 * ph));
    h0[i] = hum;
    h1[i] = hum;
  }
  const exSrc = ctx.createBufferSource();
  exSrc.buffer = extra;
  exSrc.connect(n.sum);
  const humSrc = ctx.createBufferSource();
  humSrc.buffer = humBuf;
  humSrc.connect(n.humGain);
  n.humGain.gain.value = 1;

  src.start(0);
  exSrc.start(0);
  humSrc.start(0);
  const rendered = await ctx.startRendering();
  const o0 = rendered.getChannelData(0);
  const o1 = rendered.getChannelData(1);
  const skip = frames - outFrames;
  const out = new Float32Array(outFrames * 2);
  for (let i = 0; i < outFrames; i++) {
    out[i * 2] = o0[skip + i];
    out[i * 2 + 1] = o1[skip + i];
  }
  return out;
}

export function silence(seconds) {
  return new Float32Array(Math.round(seconds * SR) * 2);
}

export const SAMPLE_RATE = SR;
