// VCR on-screen display: a 5x7 pixel font drawn into a canvas that the shader lays over the signal.

const G = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  ',': ['.....', '.....', '.....', '.....', '.##..', '..#..', '.#...'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '/': ['.....', '....#', '...#.', '..#..', '.#...', '#....', '.....'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
  '#': ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'],
  '>': ['#....', '##...', '###..', '####.', '###..', '##...', '#....'],
  '<': ['....#', '...##', '..###', '.####', '..###', '...##', '....#'],
  '|': ['##.##', '##.##', '##.##', '##.##', '##.##', '##.##', '##.##'],
  '*': ['.....', '#####', '#####', '#####', '#####', '#####', '.....'],
  '@': ['.###.', '#####', '#####', '#####', '#####', '#####', '.###.'],
  '[': ['#####', '#####', '#####', '#####', '#####', '#####', '#####'],
  ']': ['#####', '#...#', '#...#', '#...#', '#...#', '#...#', '#####'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

// Symbols typed into text map onto the glyph table: > play, < rewind, | pause, * stop, @ record dot.
const ALIAS = { '▶': '>', '◀': '<', '⏸': '|', '■': '*', '●': '@' };

const COLORS = {
  White: '#f2f2f2',
  Yellow: '#f5d63d',
  Green: '#4fe36b',
  Red: '#f23a2e',
};

const MODE_TEXT = { play: 'PLAY >', pause: 'PAUSE |', ff: 'FF >>', rew: 'REW <<', stop: 'STOP *' };

export class Osd {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.key = '';
    this.visible = false;
  }

  // Returns true when the canvas was redrawn and needs uploading.
  update(V, st, w, h) {
    const items = this.layout(V, st);
    this.visible = items.length > 0;
    const key = `${w}x${h}|${JSON.stringify(items)}|${V.deck.osdScale}|${V.deck.osdShadow}`;
    if (key === this.key) return false;
    this.key = key;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    const px = Math.max(1, Math.round(V.deck.osdScale * (h / 240)));
    const mx = Math.round(w * 0.075);
    const my = Math.round(h * 0.07);
    const lineH = 9 * px;
    for (const it of items) {
      const tw = textWidth(it.text, px);
      let x = it.align === 'right' ? w - mx - tw : it.align === 'center' ? Math.round((w - tw) / 2) : mx;
      let y = it.v === 'bottom' ? h - my - 7 * px - it.row * lineH : it.v === 'middle' ? Math.round(h * 0.62) + it.row * lineH : my + it.row * lineH;
      this.drawText(it.text, x, y, px, it.color, V.deck.osdShadow);
    }
    return true;
  }

  layout(V, st) {
    const d = V.deck;
    if (!V.deck.enabled) return [];
    const out = [];
    const stamp = COLORS[d.stampColor] || COLORS.White;
    const showMode = d.modeText === 'Always' || (d.modeText === '5 seconds' && st.sinceTransport < 5);
    let leftRow = 0;
    let rightRow = 0;
    if (d.rec && Math.floor(st.wallTime * 1.6) % 2 === 0) {
      out.push({ text: '@ REC', align: 'left', v: 'top', row: leftRow, color: COLORS.Red });
    }
    if (d.rec) leftRow++;
    if (showMode) {
      out.push({ text: MODE_TEXT[st.transport] || 'PLAY >', align: 'left', v: 'top', row: leftRow++, color: COLORS.White });
    }
    if (d.channel) {
      out.push({ text: `CH ${String(Math.round(d.channelNum)).padStart(2, '0')}`, align: 'right', v: 'top', row: rightRow++, color: COLORS.Green });
    }
    if (d.counter !== 'Off') {
      const t = d.counter === 'Time remaining' ? Math.max(0, st.duration - st.time) : st.time;
      const prefix = d.speedLabel && V.vhs.enabled ? `${V.vhs.speed} ` : '';
      const sign = d.counter === 'Time remaining' ? '-' : '';
      out.push({ text: `${prefix}${sign}${clock(t)}`, align: 'right', v: 'bottom', row: 0, color: COLORS.White });
    }
    if (d.date) {
      out.push({ text: (d.dateText || '').toUpperCase(), align: 'left', v: 'bottom', row: 0, color: stamp });
      const tt = runningTime(d.timeText || '', st.time);
      if (tt) out.push({ text: tt, align: 'left', v: 'bottom', row: 1, color: stamp });
    }
    if (d.custom) out.push({ text: d.custom.toUpperCase(), align: 'center', v: 'bottom', row: d.date || d.counter !== 'Off' ? 2 : 0, color: COLORS.White });
    if (st.trackingMeter > 0) {
      const n = 14;
      const lit = Math.max(1, Math.round(n * st.trackingMeter));
      out.push({ text: 'TRACKING', align: 'center', v: 'middle', row: 0, color: COLORS.White });
      out.push({ text: '['.repeat(lit) + ']'.repeat(n - lit), align: 'center', v: 'middle', row: 1, color: COLORS.White });
    }
    return out;
  }

  drawText(text, x, y, px, color, outline) {
    const ctx = this.ctx;
    const chars = [...text].map((c) => ALIAS[c] || c.toUpperCase());
    const paint = (ox, oy, fill) => {
      ctx.fillStyle = fill;
      let cx = x;
      for (const c of chars) {
        const g = G[c] || G['?'];
        for (let r = 0; r < 7; r++) {
          const row = g[r];
          for (let k = 0; k < 5; k++) if (row[k] === '#') ctx.fillRect(cx + k * px + ox, y + r * px + oy, px, px);
        }
        cx += 6 * px;
      }
    };
    if (outline) {
      const o = Math.max(1, Math.round(px / 2));
      paint(o, o, 'rgba(0,0,0,0.85)');
      paint(-o, 0, 'rgba(0,0,0,0.55)');
      paint(0, -o, 'rgba(0,0,0,0.55)');
    }
    paint(0, 0, color);
  }
}

function textWidth(text, px) {
  return [...text].length * 6 * px - px;
}

function clock(t) {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function runningTime(text, elapsed) {
  const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\s*$/i.exec(text);
  if (!m) return text.toUpperCase();
  let h = parseInt(m[1], 10);
  const mi = parseInt(m[2], 10);
  const se = m[3] ? parseInt(m[3], 10) : 0;
  const ampm = m[4] ? m[4].toUpperCase() : null;
  if (ampm === 'PM' && h < 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  let total = h * 3600 + mi * 60 + se + Math.floor(elapsed);
  total %= 86400;
  let hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  if (ampm) {
    const pm = hh >= 12;
    hh %= 12;
    if (hh === 0) hh = 12;
    const base = `${hh}:${String(mm).padStart(2, '0')}`;
    return `${m[3] ? `${base}:${String(ss).padStart(2, '0')}` : base} ${pm ? 'PM' : 'AM'}`;
  }
  const base = `${hh}:${String(mm).padStart(2, '0')}`;
  return m[3] ? `${base}:${String(ss).padStart(2, '0')}` : base;
}
