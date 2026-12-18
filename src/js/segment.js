// Seven-segment LED counter, like the display on the front of a VCR. Unlit segments stay faintly visible.

const SEG = {
  a: '3,1 9,1 10,2 9,3 3,3 2,2',
  b: '10,3 11,4 11,8 10,9 9,8 9,4',
  c: '10,11 11,12 11,16 10,17 9,16 9,12',
  d: '3,17 9,17 10,18 9,19 3,19 2,18',
  e: '2,11 3,12 3,16 2,17 1,16 1,12',
  f: '2,3 3,4 3,8 2,9 1,8 1,4',
  g: '3,9 9,9 10,10 9,11 3,11 2,10',
};

const DIGITS = {
  0: 'abcdef',
  1: 'bc',
  2: 'abged',
  3: 'abgcd',
  4: 'fgbc',
  5: 'afgcd',
  6: 'afgedc',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
  '-': 'g',
  ' ': '',
};

function digitSvg(ch) {
  const lit = DIGITS[ch] ?? '';
  const polys = Object.entries(SEG)
    .map(([k, pts]) => `<polygon points="${pts}" class="${lit.includes(k) ? 'on' : 'off'}"/>`)
    .join('');
  return `<svg class="seg-digit" viewBox="0 0 12 20" aria-hidden="true"><g transform="skewX(-7) translate(2 0)">${polys}</g></svg>`;
}

function colonSvg(lit) {
  const c = lit ? 'on' : 'off';
  return `<svg class="seg-colon" viewBox="0 0 4 20" aria-hidden="true"><rect x="1" y="5.5" width="2" height="2" class="${c}"/><rect x="0.4" y="12.5" width="2" height="2" class="${c}"/></svg>`;
}

export class SegmentDisplay {
  constructor(el) {
    this.el = el;
    this.text = null;
  }

  set(text, colonsLit = true) {
    const key = `${text}|${colonsLit}`;
    if (key === this.text) return;
    this.text = key;
    this.el.innerHTML = [...text].map((ch) => (ch === ':' ? colonSvg(colonsLit) : digitSvg(ch))).join('');
    this.el.setAttribute('aria-label', text.trim());
  }
}
