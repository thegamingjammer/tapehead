// Deterministic glitch events. A seed plus a rate always produces the same events at the same
// times, so the preview and the export agree. Hand-triggered events are stored with their time.

export const GLITCH_DURATION = {
  tracking: [0.45, 1.6],
  chew: [0.7, 2.4],
  dropout: [0.2, 0.7],
  loss: [0.2, 1.0],
  roll: [0.7, 1.5],
  clog: [0.6, 2.2],
  color: [0.3, 1.6],
  jitter: [0.3, 1.1],
};

export function hash3(a, b, c) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function envelope(type, u) {
  const attack = type === 'loss' ? 0.02 : 0.08;
  const release = type === 'roll' ? 0.05 : 0.22;
  let e = smooth(0, attack, u) * (1 - smooth(1 - release, 1, u));
  if (type === 'tracking' || type === 'chew') e *= 0.72 + 0.28 * Math.sin(u * 37.0);
  return e;
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function scheduledEvents(t0, t1, cfg) {
  const out = [];
  if (!cfg || !cfg.enabled || cfg.rate <= 0 || !cfg.types || !cfg.types.length) return out;
  const p = Math.min(0.9, cfg.rate / 60);
  const seed = cfg.seed | 0;
  for (let k = Math.floor(t0) - 3; k <= Math.floor(t1); k++) {
    if (k < 0) continue;
    if (hash3(seed, k, 1) >= p) continue;
    const type = cfg.types[Math.floor(hash3(seed, k, 2) * cfg.types.length) % cfg.types.length];
    const [d0, d1] = GLITCH_DURATION[type];
    const start = k + hash3(seed, k, 3);
    const dur = d0 + (d1 - d0) * hash3(seed, k, 4);
    const strength = (cfg.intensity / 100) * (0.6 + 0.4 * hash3(seed, k, 5));
    const rolls = 1 + Math.floor(hash3(seed, k, 6) * 2);
    if (start + dur < t0 || start > t1) continue;
    out.push({ t: start, dur, type, strength, rolls, auto: true });
  }
  return out;
}

export function glitchState(t, cfg, manual) {
  const st = { tracking: 0, chew: 0, dropout: 0, loss: 0, roll: 0, clog: 0, color: 0, jitter: 0, rollOffset: 0, chewPos: 0 };
  const evs = scheduledEvents(t, t, cfg);
  if (manual) for (const e of manual) if (t >= e.t && t <= e.t + e.dur) evs.push(e);
  for (const e of evs) {
    if (t < e.t || t > e.t + e.dur) continue;
    const u = (t - e.t) / e.dur;
    const v = envelope(e.type, u) * e.strength;
    st[e.type] = Math.max(st[e.type], v);
    if (e.type === 'roll') {
      st.rollOffset += (e.rolls || 1) * smooth(0, 1, u) * Math.min(1, e.strength * 1.4);
    }
    if (e.type === 'chew') st.chewPos = u;
  }
  return st;
}

export function manualEvent(type, t, strength = 0.9) {
  const [d0, d1] = GLITCH_DURATION[type];
  return { t, dur: (d0 + d1) / 2, type, strength, rolls: 1, auto: false };
}

// Level for the on-screen TRACKING bar while a tracking slip plays (0 hides it).
export function trackingMeter(g, t) {
  if (g.tracking < 0.08) return 0;
  return Math.min(1, Math.max(0.08, 0.5 + 0.35 * Math.sin(t * 2.7) + 0.1 * Math.sin(t * 9.1)));
}
