// Inspector widgets. Each builder returns { el, set(value) } and reports edits through onChange(value, commit).

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

export function formatValue(p, v) {
  if (p.type !== 'range') return String(v);
  const decimals = p.step < 1 ? (p.step < 0.1 ? 2 : p.step === 0.25 ? 2 : 1) : 0;
  const n = Number(v).toFixed(decimals);
  const unit = p.unit === '%' ? '%' : p.unit ? ` ${p.unit}` : '';
  if (p.unit === '°') return `${n}°`;
  return `${n}${unit}`;
}

function snap(p, v) {
  const s = p.step || 1;
  const c = Math.min(p.max, Math.max(p.min, v));
  return Math.round((c - p.min) / s) * s + p.min;
}

export function rangeControl(p, value, onChange) {
  const el = h('div', 'ctl ctl-range');
  const head = h('div', 'ctl-head');
  const label = h('label', 'ctl-label', p.label);
  const input = h('input', 'ctl-value');
  input.type = 'text';
  input.spellcheck = false;
  input.setAttribute('aria-label', `${p.label} value`);
  head.append(label, input);
  const track = h('div', 'slider');
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-label', p.label);
  track.setAttribute('aria-valuemin', p.min);
  track.setAttribute('aria-valuemax', p.max);
  const rail = h('div', 'slider-rail');
  const fill = h('div', 'slider-fill');
  const knob = h('div', 'slider-knob');
  const defMark = h('div', 'slider-def');
  rail.append(fill, defMark);
  track.append(rail, knob);
  el.append(head, track);
  if (p.hint) el.append(h('p', 'ctl-hint', p.hint));

  let cur = value;
  const bipolar = p.min < 0 && p.max > 0;
  const frac = (v) => (v - p.min) / (p.max - p.min);

  function paint() {
    const f = frac(cur);
    knob.style.left = `${f * 100}%`;
    if (bipolar) {
      const z = frac(0);
      fill.style.left = `${Math.min(z, f) * 100}%`;
      fill.style.width = `${Math.abs(f - z) * 100}%`;
    } else {
      fill.style.left = '0%';
      fill.style.width = `${f * 100}%`;
    }
    defMark.style.left = `${frac(p.def) * 100}%`;
    el.classList.toggle('is-changed', Math.abs(cur - p.def) > 1e-9);
    if (document.activeElement !== input) input.value = formatValue(p, cur);
    track.setAttribute('aria-valuenow', cur);
  }

  function setFromX(clientX, fine, commit) {
    const r = rail.getBoundingClientRect();
    let f = (clientX - r.left) / r.width;
    f = Math.min(1, Math.max(0, f));
    const v = snap(p, p.min + f * (p.max - p.min));
    if (v !== cur || commit) {
      cur = v;
      paint();
      onChange(cur, commit);
    }
  }

  let dragging = false;
  let fineStart = null;
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    track.setPointerCapture(e.pointerId);
    track.classList.add('is-dragging');
    fineStart = e.shiftKey ? { x: e.clientX, v: cur } : null;
    if (!fineStart) setFromX(e.clientX, false, false);
  });
  track.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (e.shiftKey) {
      if (!fineStart) fineStart = { x: e.clientX, v: cur };
      const r = rail.getBoundingClientRect();
      const dv = ((e.clientX - fineStart.x) / r.width) * (p.max - p.min) * 0.1;
      const v = snap(p, fineStart.v + dv);
      if (v !== cur) {
        cur = v;
        paint();
        onChange(cur, false);
      }
    } else {
      fineStart = null;
      setFromX(e.clientX, false, false);
    }
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    track.classList.remove('is-dragging');
    onChange(cur, true);
  };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
  track.addEventListener('dblclick', () => {
    cur = p.def;
    paint();
    onChange(cur, true);
  });
  track.addEventListener('keydown', (e) => {
    const big = (p.max - p.min) / 10;
    const step = e.shiftKey ? big : p.step || 1;
    let v = cur;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v += step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v -= step;
    else if (e.key === 'Home') v = p.min;
    else if (e.key === 'End') v = p.max;
    else return;
    e.preventDefault();
    e.stopPropagation();
    cur = snap(p, v);
    paint();
    onChange(cur, true);
  });
  input.addEventListener('focus', () => {
    input.value = String(cur);
    input.select();
  });
  const commitInput = () => {
    const n = parseFloat(input.value);
    if (Number.isFinite(n)) {
      cur = snap(p, n);
      onChange(cur, true);
    }
    input.blur();
    paint();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') commitInput();
    if (e.key === 'Escape') {
      input.blur();
      paint();
    }
  });
  input.addEventListener('blur', () => paint());
  input.addEventListener('change', commitInput);
  label.addEventListener('dblclick', () => {
    cur = p.def;
    paint();
    onChange(cur, true);
  });

  paint();
  return {
    el,
    set(v) {
      cur = v;
      paint();
    },
  };
}

export function choiceControl(p, value, onChange) {
  const el = h('div', 'ctl ctl-choice');
  const head = h('div', 'ctl-head');
  head.append(h('span', 'ctl-label', p.label));
  const group = h('div', 'seg');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', p.label);
  if (p.options.length > 3 || p.options.some((o) => o.length > 9)) group.classList.add('seg-wrap');
  const buttons = p.options.map((opt) => {
    const b = h('button', 'seg-btn', opt);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => {
      cur = opt;
      paint();
      onChange(cur, true);
    });
    group.append(b);
    return b;
  });
  el.append(head, group);
  if (p.hint) el.append(h('p', 'ctl-hint', p.hint));
  let cur = value;
  function paint() {
    buttons.forEach((b, i) => {
      const on = p.options[i] === cur;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    el.classList.toggle('is-changed', cur !== p.def);
  }
  paint();
  return {
    el,
    set(v) {
      cur = v;
      paint();
    },
  };
}

export function toggleControl(p, value, onChange) {
  const el = h('div', 'ctl ctl-toggle');
  const b = h('button', 'switch');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  const lamp = h('span', 'lamp');
  b.append(lamp, h('span', 'switch-label', p.label));
  el.append(b);
  if (p.hint) el.append(h('p', 'ctl-hint', p.hint));
  let cur = value;
  b.addEventListener('click', () => {
    cur = !cur;
    paint();
    onChange(cur, true);
  });
  function paint() {
    b.classList.toggle('is-on', !!cur);
    b.setAttribute('aria-checked', cur ? 'true' : 'false');
    el.classList.toggle('is-changed', cur !== p.def);
  }
  paint();
  return {
    el,
    set(v) {
      cur = v;
      paint();
    },
  };
}

export function textControl(p, value, onChange) {
  const el = h('div', 'ctl ctl-text');
  const head = h('div', 'ctl-head');
  const label = h('label', 'ctl-label', p.label);
  head.append(label);
  const input = h('input', 'text-in');
  input.type = 'text';
  input.spellcheck = false;
  input.maxLength = 28;
  input.value = value;
  input.placeholder = 'Empty';
  input.setAttribute('aria-label', p.label);
  input.addEventListener('keydown', (e) => e.stopPropagation());
  input.addEventListener('input', () => onChange(input.value, false));
  input.addEventListener('change', () => onChange(input.value, true));
  el.append(head, input);
  if (p.hint) el.append(h('p', 'ctl-hint', p.hint));
  return {
    el,
    set(v) {
      if (document.activeElement !== input) input.value = v;
    },
  };
}

export function multiControl(p, value, onChange) {
  const el = h('div', 'ctl ctl-multi');
  const head = h('div', 'ctl-head');
  head.append(h('span', 'ctl-label', p.label));
  const group = h('div', 'chips');
  let cur = [...value];
  const buttons = p.options.map((opt) => {
    const b = h('button', 'chip', opt.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      cur = cur.includes(opt.id) ? cur.filter((x) => x !== opt.id) : [...cur, opt.id];
      paint();
      onChange([...cur], true);
    });
    group.append(b);
    return b;
  });
  el.append(head, group);
  function paint() {
    buttons.forEach((b, i) => {
      const on = cur.includes(p.options[i].id);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  paint();
  return {
    el,
    set(v) {
      cur = [...v];
      paint();
    },
  };
}

export function buildControl(p, value, onChange) {
  switch (p.type) {
    case 'range':
      return rangeControl(p, value, onChange);
    case 'select':
      return choiceControl(p, value, onChange);
    case 'toggle':
      return toggleControl(p, value, onChange);
    case 'text':
      return textControl(p, value, onChange);
    case 'multi':
      return multiControl(p, value, onChange);
    default:
      throw new Error(`Unknown control type ${p.type}`);
  }
}
