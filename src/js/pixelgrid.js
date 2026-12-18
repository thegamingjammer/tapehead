// Pixel art mode: find the grid an image was drawn on, then lay the signal out on it.
// Per axis, colour steps are summed as phasors at 2*pi*x/p; they only line up when p is the art pixel size.

const EDGE = 26;
const MIN_CELLS = 32;

function edgeProfiles(d, W, H) {
  const ex = new Float32Array(W);
  const ey = new Float32Array(H);
  const row = W * 4;
  for (let y = 0; y < H; y++) {
    let i = y * row;
    for (let x = 0; x < W; x++, i += 4) {
      if (x + 1 < W) {
        const dx = Math.max(Math.abs(d[i] - d[i + 4]), Math.abs(d[i + 1] - d[i + 5]), Math.abs(d[i + 2] - d[i + 6]));
        if (dx > EDGE) ex[x + 1] += 1;
      }
      if (y + 1 < H) {
        const j = i + row;
        const dy = Math.max(Math.abs(d[i] - d[j]), Math.abs(d[i + 1] - d[j + 1]), Math.abs(d[i + 2] - d[j + 2]));
        if (dy > EDGE) ey[y + 1] += 1;
      }
    }
  }
  return [ex, ey];
}

function makeScorer(profile) {
  const pos = [];
  const wt = [];
  let total = 0;
  for (let k = 0; k < profile.length; k++) {
    if (profile[k] > 0) {
      pos.push(k);
      wt.push(profile[k]);
      total += profile[k];
    }
  }
  const score = (p) => {
    let re = 0;
    let im = 0;
    const w = (2 * Math.PI) / p;
    for (let k = 0; k < pos.length; k++) {
      const a = w * pos[k];
      re += wt[k] * Math.cos(a);
      im += wt[k] * Math.sin(a);
    }
    return { s: Math.hypot(re, im) / total, phase: (((Math.atan2(im, re) / (2 * Math.PI)) * p) % p + p) % p };
  };
  return { score, total };
}

// Cell size and offset along one axis, in source pixels. p = 1 means no grid coarser than the pixels.
function findPeriod(profile, n) {
  const { score, total } = makeScorer(profile);
  if (total < 24) return { p: 1, phase: 0, s: 0 };
  const maxP = Math.min(24, n / MIN_CELLS);
  const trials = [];
  let best = 0;
  for (let p = 1.5; p <= maxP; p += Math.max(0.0005, (p * p) / (n * 4))) {
    const { s } = score(p);
    trials.push([p, s]);
    if (s > best) best = s;
  }
  if (best < 0.45) return { p: 1, phase: 0, s: best };
  // The real cell is the largest size that lines up: fractions of it line up too, multiples don't.
  let pick = trials[trials.length - 1][0];
  for (let i = trials.length - 1; i >= 0; i--) {
    if (trials[i][1] >= best * 0.8) {
      let j = i;
      while (j > 0 && trials[j - 1][1] > trials[j][1]) j--;
      pick = trials[j][0];
      break;
    }
  }
  // Refine, then prefer an exact fit to the frame when it scores as well.
  let p = pick;
  let s = score(p).s;
  for (let span = Math.max(0.01, (p * p) / n); span > 1e-5; span /= 2) {
    for (const c of [p - span, p + span]) {
      const t = score(c).s;
      if (t > s) {
        s = t;
        p = c;
      }
    }
  }
  // Upscales are usually clean ratios (9/2, 45/8) or fill the frame exactly. Prefer those when they fit as well.
  const snaps = [n / Math.round(n / p)];
  for (let b = 1; b <= 8; b++) snaps.push(Math.round(p * b) / b);
  let bestSnap = null;
  for (const c of snaps) {
    if (Math.abs(c - p) > Math.max(0.006, p * 0.0015)) continue;
    const t = score(c).s;
    if (t >= s - 0.03 && (!bestSnap || t > bestSnap.t)) bestSnap = { c, t };
  }
  if (bestSnap) {
    p = bestSnap.c;
    s = bestSnap.t;
  }
  return { p, phase: score(p).phase, s };
}

// Cell size and origin as fractions of the frame, or null when there is no grid.
export function detectGrid(data, W, H) {
  const [ex, ey] = edgeProfiles(data, W, H);
  const gx = findPeriod(ex, W);
  const gy = findPeriod(ey, H);
  const coarse = gx.p > 1.4 || gy.p > 1.4;
  if (!coarse && H > 600) return null;
  if (H / gy.p > 600 || W / gx.p > 1280) return null;
  return {
    cu: gx.p / W,
    cv: gy.p / H,
    ou: gx.phase / W,
    ov: gy.phase / H,
    px: gx.p,
    py: gy.p,
    cols: W / gx.p,
    rows: H / gy.p,
    confidence: Math.min(gx.p > 1.4 ? gx.s : 1, gy.p > 1.4 ? gy.s : 1),
  };
}

export const PIXEL_RES = ['Auto', '256 × 224', '256 × 240', '320 × 224', '320 × 240', '160 × 144', '384 × 224', '640 × 480', 'Custom'];

const FIT = { Fill: 0, Fit: 1, Stretch: 2 };

function snapIndex(v, up) {
  const r = Math.round(v);
  if (Math.abs(v - r) < 0.05) return r;
  return up ? Math.ceil(v) : Math.floor(v);
}

// Art pixel layout for the current framing, snapped to whole art pixels.
export function artLayout(V, grid, srcW, srcH) {
  const inp = V.input;
  if (!inp.pixelArt || !srcW || !srcH) return null;
  let g = null;
  if (inp.pixelRes === 'Auto') g = grid;
  else {
    const [w, h] = inp.pixelRes === 'Custom' ? [inp.pixelW, inp.pixelH] : inp.pixelRes.split('×').map((x) => parseInt(x, 10));
    if (w > 0 && h > 0) g = { cu: 1 / w, cv: 1 / h, ou: 0, ov: 0 };
  }
  if (!g) return null;

  const frameAspect = inp.aspect === '16:9' ? 16 / 9 : 4 / 3;
  const srcAspect = srcW / srcH;
  const fit = FIT[inp.fit] ?? 0;
  const sc = [1, 1];
  if (fit === 0) {
    if (srcAspect > frameAspect) sc[0] = frameAspect / srcAspect;
    else sc[1] = srcAspect / frameAspect;
  } else if (fit === 1) {
    if (srcAspect > frameAspect) sc[1] = srcAspect / frameAspect;
    else sc[0] = frameAspect / srcAspect;
  }
  const z = inp.zoom / 100;
  const u0 = 0.5 - sc[0] / (2 * z);
  const u1 = 0.5 + sc[0] / (2 * z);
  const v0 = 0.5 - sc[1] / (2 * z);
  const v1 = 0.5 + sc[1] / (2 * z);
  const c0 = snapIndex((u0 - g.ou) / g.cu, false);
  const c1 = snapIndex((u1 - g.ou) / g.cu, true);
  const r0 = snapIndex((v0 - g.ov) / g.cv, false);
  const r1 = snapIndex((v1 - g.ov) / g.cv, true);
  const cols = Math.max(8, Math.min(2048, c1 - c0));
  const rows = Math.max(8, Math.min(1200, r1 - r0));
  const m = Math.max(1, Math.round(960 / cols));
  const cellPx = Math.min(g.cu * srcW, g.cv * srcH);
  return {
    cols,
    rows,
    m,
    cell: [g.cu, g.cv],
    origin: [g.ou + c0 * g.cu, g.ov + r0 * g.cv],
    spread: cellPx >= 2.5 ? 0.22 : 0,
  };
}
