// Turns the control values into per-pass shader uniforms for one frame.
import { hash3 } from './glitch.js';

const SPEED = { SP: 1, LP: 1.3, EP: 1.65 };
const FIT = { Fill: 0, Fit: 1, Stretch: 2 };
const MASK = { None: 0, 'Aperture grille': 1, 'Slot mask': 2, 'Shadow mask': 3 };
const BEZEL = { None: 0, 'Black plastic': 1, 'Grey plastic': 2 };
const LOSS = { Static: 0, 'Blue screen': 1, Black: 2 };

const lerp = (a, b, t) => a + (b - a) * t;
const fract = (x) => ((x % 1) + 1) % 1;
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function signalSize(V, art = null) {
  const aspect = V.input.aspect === '16:9' ? 16 / 9 : 4 / 3;
  if (art) return { w: art.cols * art.m, h: art.rows, aspect };
  const h = parseInt(V.input.lines, 10) || 480;
  const w = Math.round((h * aspect * 1.5) / 2) * 2;
  return { w, h, aspect };
}

function kelvinRGB(k) {
  const t = k / 100;
  let r;
  let g;
  let b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return [r, g, b].map((v) => Math.min(255, Math.max(1, v)) / 255);
}

function kelvinMul(k) {
  const a = kelvinRGB(k);
  const n = kelvinRGB(6500);
  const m = a.map((v, i) => Math.pow(v / n[i], 2.2));
  const lum = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
  return m.map((v) => v / lum);
}

/**
 * s: { time, noiseTime, frame, field, dt, transport, glitch, outW, outH, split, power, osd, advance }
 */
export function buildUniforms(V, s) {
  const art = s.art || null;
  const { w: SW, h: SH, aspect } = signalSize(V, art);
  const hx = 4 / 3 / aspect;
  const lineK = SH / 480;
  const refPx = SW / (480 * aspect);
  const on = (m) => !!(V[m] && V[m].enabled);
  const g = s.glitch;
  const T = s.time;
  const NT = s.noiseTime;
  const frame = s.frame;
  const { vhs, noise, tracking: tr, damage: dmg, rf, deck, picture: pic, crt } = V;

  const wear = on('damage') ? dmg.wear / 100 : 0;
  const speedK = on('vhs') ? SPEED[vhs.speed] || 1 : 1;
  const signal = on('rf') ? rf.signal / 100 : 1;
  const weak = 1 - signal;
  const paused = s.transport === 'pause';
  const searching = s.transport === 'ff' || s.transport === 'rew';
  const pauseLook = on('deck') ? deck.pauseLook : 'Clean';
  const searchLook = on('deck') ? deck.searchLook : false;

  const encode = {
    uOutAspect: aspect,
    uFit: FIT[V.input.fit] ?? 0,
    uZoom: V.input.zoom / 100,
    uGain: 1 + V.input.gain / 100,
    uPix: art ? 1 : 0,
    uArtSize: art ? [art.cols, art.rows] : [1, 1],
    uCell: art ? art.cell : [1, 1],
    uOrigin: art ? art.origin : [0, 0],
    uSpread: art ? art.spread : 0,
  };

  const composite = {
    uSize: [SW, SH],
    uFreq: 188 / SW,
    uFrame: frame,
    uAmount: on('rf') ? rf.composite / 100 : 0,
  };

  // Tape playback and timing.
  const vOn = on('vhs');
  const lumaRes = vOn ? vhs.lumaRes / 100 : 1;
  const chromaRes = vOn ? vhs.chromaRes / 100 : 1;
  const sigL = vOn ? lerp(0.0042, 0.0004, Math.pow(lumaRes, 0.8)) * speedK * (1 + wear * 0.7) * hx : 0.0002 * hx;
  const sigC = vOn ? lerp(0.026, 0.0018, chromaRes) * speedK * (1 + wear * 0.5) * hx : 0.0002 * hx;
  const sigW = lerp(0.0015, 0.012, (vOn ? vhs.halo : 40) / 100) * hx;
  const sharp = vOn ? (vhs.edge / 100) * 1.6 : 0;
  const smear = vOn ? (vhs.smear / 100) * 0.9 : 0;
  const chromaShift = vOn ? (vhs.chromaShift + wear * 2) / (480 * aspect) : 0;
  const hueRot = vOn ? (vhs.hue * Math.PI) / 180 : 0;
  const phaseNoise = vOn ? vhs.phaseNoise / 100 + wear * 0.3 : 0;
  const sat = vOn ? (vhs.saturation / 100) * (1 - wear * 0.35) : 1;

  const trOn = on('tracking');
  let jitter = (trOn ? tr.jitter / 100 : 0) + wear * 0.15 + g.jitter * 2.2 + weak * 0.5;
  let skew = (trOn ? tr.skew / 100 : 0) + g.jitter * 0.9 + g.tracking * 0.5;
  let tracking = (trOn ? tr.tracking / 100 : 0) + g.tracking * 1.3;
  let bands = trOn ? Math.round(tr.bands) : 1;
  let bandH = lerp(6, 90, (trOn ? tr.bandHeight : 30) / 100) * lineK;
  let bandPos = fract(T * ((trOn ? tr.bandSpeed : 15) / 100) * 0.25);
  if (g.tracking > 0.05) bandH = Math.max(bandH, 38 * lineK);
  const headSwitch = trOn ? tr.headSwitch / 100 : 0;
  const headLines = (trOn ? tr.headLines : 8) * lineK;
  const wave = trOn ? (tr.wave / 100) * 0.006 * hx : 0;
  const waveFreq = lerp(0.004, 0.15, (trOn ? tr.waveFreq : 30) / 100) / lineK;

  const vBlank = Math.round(SH * 0.075);
  const total = SH + vBlank;
  let vShift = 0;
  if (trOn && tr.vRoll > 0) vShift += T * (tr.vRoll / 100) * 1.5 * total;
  vShift += g.rollOffset * total;
  const vj = (trOn ? tr.vJitter / 100 : 0) + g.jitter * 0.6;
  vShift += (hash3(frame, 7, 3) - 0.5) * vj * 3 * lineK;

  if (paused && pauseLook === 'Noise bar') {
    tracking = Math.max(tracking, 1.0);
    bands = 1;
    bandPos = 0.86;
    bandH = 24 * lineK;
  }
  if (paused && pauseLook === 'Shaky') {
    vShift += (hash3(Math.floor(NT * 24), 9, 9) - 0.5) * 3.5 * lineK;
    jitter += 0.6;
  }
  if (searching && searchLook) {
    tracking = Math.max(tracking, 1.15);
    bands = 3;
    bandH = 20 * lineK;
    bandPos = fract(NT * (s.transport === 'ff' ? 0.8 : -0.8));
    skew += 0.6;
  }

  const dOn = on('damage');
  let crease = dOn ? dmg.crease / 100 : 0;
  let creasePos = fract(T * ((dOn ? dmg.creaseSpeed : 20) / 100) * 0.12 + 0.3);
  if (g.chew > 0.02) {
    crease = Math.max(crease, g.chew);
    creasePos = g.chewPos;
  }
  const wrinkle = (dOn ? dmg.wrinkle / 100 : 0) + g.chew * 0.7;
  const xScale = 1 + wrinkle * 0.015 * Math.sin(T * 1.3);

  const base = {
    uSize: [SW, SH],
    uFrame: frame,
    uTime: T,
    uJitter: jitter,
    uWave: wave,
    uWaveFreq: waveFreq,
    uSkew: skew * hx,
    uHeadSwitch: headSwitch,
    uHeadLines: headLines,
    uTracking: tracking,
    uBandH: bandH,
    uBandPos: bandPos,
    uBands: bands,
    uCrease: crease,
    uCreasePos: creasePos,
    uWrinkle: wrinkle,
    uVShift: vShift,
    uVBlank: vBlank,
    uXScale: xScale,
  };

  const gens = vOn ? Math.max(1, Math.round(vhs.generations)) : 1;
  const tapeGens = [];
  for (let i = 0; i < gens; i++) {
    const first = i === 0;
    tapeGens.push({
      ...base,
      uFirst: first ? 1 : 0,
      uFrame: frame * 13 + i * 101,
      uSigL: first ? sigL : sigL * 0.75,
      uSigC: first ? sigC : sigC * 0.6,
      uSigW: sigW,
      uSharp: first ? sharp : sharp * 0.7,
      uSmear: first ? smear : smear * 0.5,
      uChromaShift: first ? chromaShift : chromaShift * 0.5,
      uHueRot: first ? hueRot : 0,
      uPhaseNoise: first ? phaseNoise : phaseNoise * 0.5,
      uSat: first ? sat : sat > 0 ? Math.min(1, 0.93 + (sat - 1) * 0.2) : 0,
      uGenNoise: first ? 0 : 0.035,
    });
  }

  const nOn = on('noise');
  const rOn = on('rf');
  const cf = dOn ? dmg.colorFlicker / 100 : 0;
  const flick = hash3(Math.floor(T * 12), 3, 5) < cf * 0.45 ? 1 : 0;
  const pOn = on('picture');

  const damage = {
    uSize: [SW, SH],
    uFrame: frame,
    uTime: NT,
    uChromaDrop: vOn ? vhs.chromaDrop * lineK : 0,
    uChromaSmear: vOn ? vhs.chromaSmear / 100 : 0,
    uGhost: (rOn ? rf.ghost / 100 : 0) + weak * 0.3,
    uGhostDelay: lerp(0.004, 0.06, (rOn ? rf.ghostDelay : 30) / 100) * hx,
    uHum: rOn ? rf.hum / 100 : 0,
    uHumPhase: T * ((rOn ? rf.humSpeed : 20) / 100) * 0.5,
    uInterf: rOn ? rf.interference / 100 : 0,
    uInterfFreq: rOn ? rf.interfFreq / 100 : 0.4,
    uLumaNoise: (nOn ? (noise.luma / 100) * Math.sqrt(speedK) : 0) + wear * 0.25 + weak * 0.7 + g.clog * 0.3,
    uGrain: Math.max(0.5, (nOn ? noise.grain : 4) * refPx),
    uChromaNoise: (nOn ? noise.chroma / 100 : 0) + wear * 0.3 + weak * 0.6,
    uChromaSize: Math.max(1, (nOn ? noise.chromaSize : 14) * refPx),
    uSnow: (nOn ? noise.snow / 100 : 0) + Math.pow(weak, 1.5) * 0.9 + g.clog * 0.3,
    uDropRate: (nOn ? noise.dropouts / 100 : 0) + wear * 0.3 + g.dropout * 2.5 + g.chew * 0.6,
    uDropLen: nOn ? noise.dropLen / 100 : 0.35,
    uDarkBias: nOn ? noise.darkBias / 100 : 0,
    uStatic: (rOn ? rf.staticMix / 100 : 0) + Math.pow(weak, 2.2) * 0.6,
    uStaticSize: Math.max(1, (rOn ? rf.staticSize : 1.5) * lineK),
    uClog: (dOn ? dmg.clog / 100 : 0) + g.clog,
    uLoss: g.loss > 0 ? Math.min(1, g.loss * 1.6) : 0,
    uLossStyle: LOSS[rOn ? rf.lossStyle : 'Static'] ?? 0,
    uColorKeep: (1 - flick) * (1 - Math.min(1, g.color * 1.2)) * smoothstep(0.06, 0.4, signal),
    uBlackLift: vOn ? vhs.blackLift / 100 : 0,
    uWhiteCrush: vOn ? vhs.whiteCrush / 100 : 0,
    uBright: pOn ? (pic.brightness / 100) * 0.4 : 0,
    uContrast: pOn ? pic.contrast / 100 : 1,
    uColor: pOn ? pic.color / 100 : 1,
    uTint: pOn ? (pic.tint * Math.PI) / 180 : 0,
    uTvSharp: pOn ? pic.sharpness / 100 : 0,
    uOsdOn: s.osd ? 1 : 0,
  };

  const cOn = on('crt');
  const temporal = {
    uSize: [SW, SH],
    uPersist: cOn && crt.persistence > 0 ? Math.pow((crt.persistence / 100) * 0.82, Math.max(0.2, s.dt * 30)) : 0,
    uInterlace: cOn ? crt.interlace / 100 : 0,
    uField: s.field,
  };

  const bezel = cOn ? BEZEL[crt.bezel] ?? 0 : 0;
  const bezelSize = bezel ? (crt.bezelSize / 100) * 0.14 : 0;
  const curv = cOn ? (crt.curvature / 100) * 0.3 : 0;
  const overscan = cOn ? crt.overscan / 100 : 0;
  // Whole-pixel scanlines: shrink the tube until each line is a whole number of screen pixels at the centre.
  let intScale = 1;
  let pixShift = 0;
  if (cOn && crt.wholePixel && s.outW && s.outH) {
    const outAspect = s.outW / s.outH;
    const fy = outAspect > aspect ? 1 : aspect / outAspect;
    const perLine = (s.outH * (1 + 0.42 * curv)) / (SH * fy * (1 + bezelSize) * (1 - overscan));
    const k = Math.max(1, Math.floor(perLine + 1e-3));
    intScale = perLine / k;
    if (SH % 2 === 1 && k % 2 === 1) pixShift = (0.5 * fy) / s.outH;
  }
  const crtU = {
    uFrameAspect: aspect,
    uRawFit: FIT[V.input.fit] ?? 0,
    uRawZoom: V.input.zoom / 100,
    uCrtOn: cOn ? 1 : 0,
    uCurv: curv,
    uOverscan: overscan,
    uIntScale: intScale,
    uPixShift: pixShift,
    uCorner: cOn ? (crt.corner / 100) * 0.14 : 0,
    uScan: cOn ? crt.scanlines / 100 : 0,
    uBeam: cOn ? crt.beam / 100 : 0.5,
    uBloomW: cOn ? crt.beamBloom / 100 : 0,
    uMask: cOn ? MASK[crt.mask] ?? 0 : 0,
    uMaskStr: cOn ? crt.maskStrength / 100 : 0,
    uMaskPx: cOn ? crt.maskSize * (s.outH / 1080) : 1,
    uConv: cOn ? (crt.convergence / 100) * 0.0025 : 0,
    uHalation: cOn ? crt.halation / 100 : 0,
    uDiffusion: cOn ? crt.diffusion / 100 : 0,
    uVignette: cOn ? crt.vignette / 100 : 0,
    uFlicker: cOn ? 1 - (crt.flicker / 100) * 0.07 * hash3(frame, 11, 13) : 1,
    uReflection: cOn ? crt.reflection / 100 : 0,
    uBezel: bezel,
    uBezelSize: bezelSize,
    uGamma: pOn ? pic.gamma : 2.2,
    uTemp: pOn ? kelvinMul(pic.temp) : [1, 1, 1],
    uSplit: s.split,
    uPowerX: s.power ? s.power.x : 1,
    uPowerY: s.power ? s.power.y : 1,
    uPowerGlow: s.power ? s.power.glow : 1,
    uFrame: frame,
  };

  return {
    signal: { w: SW, h: SH },
    encode,
    composite,
    tapeGens,
    damage,
    temporal,
    crt: crtU,
    glowRadius: cOn ? lerp(1.0, 2.6, crt.diffusion / 100) : 1,
    advance: s.advance,
  };
}
