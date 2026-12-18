// Every adjustable control in the app, grouped the way a tape travels:
// source, tape playback, noise, tracking, damage, reception, events, deck, TV, tube, audio.

import { PIXEL_RES } from './pixelgrid.js';

const r = (id, label, min, max, def, extra = {}) => ({ id, label, type: 'range', min, max, def, step: 1, unit: '%', ...extra });
const sel = (id, label, options, def, extra = {}) => ({ id, label, type: 'select', options, def, ...extra });
const tog = (id, label, def, extra = {}) => ({ id, label, type: 'toggle', def, ...extra });
const txt = (id, label, def, extra = {}) => ({ id, label, type: 'text', def, ...extra });

export const GLITCH_TYPES = [
  { id: 'tracking', label: 'Tracking slip' },
  { id: 'chew', label: 'Tape chew' },
  { id: 'dropout', label: 'Dropout burst' },
  { id: 'loss', label: 'Signal loss' },
  { id: 'roll', label: 'Picture roll' },
  { id: 'clog', label: 'Head clog' },
  { id: 'color', label: 'Color drop' },
  { id: 'jitter', label: 'Jitter burst' },
];

export const MODULES = [
  {
    id: 'input',
    name: 'Input',
    blurb: 'How the source is framed before it hits the tape.',
    fixed: true,
    params: [
      sel('aspect', 'Frame shape', ['4:3', '16:9'], '4:3'),
      sel('fit', 'Fit', ['Fill', 'Fit', 'Stretch'], 'Fill', { hint: 'Fill crops to the frame, Fit adds black bars.' }),
      r('zoom', 'Zoom', 50, 200, 100),
      r('gain', 'Source brightness', -50, 50, 0, { unit: '' }),
      sel('lines', 'Video lines', ['240', '480', '576'], '480', { hint: '480 is NTSC, 576 is PAL, 240 is a low-res console or arcade signal. Pixel art mode uses the art\'s own row count instead.' }),
      tog('pixelArt', 'Pixel art mode', false, { hint: 'Reads the picture on its own pixel grid: hard pixel edges and one scanline per row of art. The art sets the line count.' }),
      sel('pixelRes', 'Art resolution', PIXEL_RES, 'Auto', { hint: 'Auto finds the grid in upscaled, letterboxed or compressed video. For smooth-scaled video, pick the size by hand.' }),
      r('pixelW', 'Custom art width', 32, 1280, 320, { unit: 'px' }),
      r('pixelH', 'Custom art height', 32, 600, 240, { unit: 'px' }),
      sel('fps', 'Export frame rate', ['Source', '23.976', '25', '29.97', '59.94'], 'Source'),
    ],
  },
  {
    id: 'vhs',
    name: 'Tape playback',
    blurb: 'The limited bandwidth of a VHS deck: soft luma, smeared color, edge halos.',
    params: [
      sel('speed', 'Tape speed', ['SP', 'LP', 'EP'], 'SP', { hint: 'Slower speeds fit more on a tape and look worse.' }),
      r('lumaRes', 'Picture sharpness', 0, 100, 45),
      r('chromaRes', 'Color sharpness', 0, 100, 25),
      r('chromaShift', 'Color shift', -12, 12, 3, { unit: 'px', step: 0.5 }),
      r('chromaDrop', 'Color drop', 0, 4, 1, { unit: 'lines', step: 0.25 }),
      r('chromaSmear', 'Vertical color smear', 0, 100, 40),
      r('edge', 'Edge enhancement', 0, 100, 35),
      r('halo', 'Halo width', 0, 100, 40),
      r('smear', 'Highlight streaking', 0, 100, 20),
      r('saturation', 'Saturation', 0, 200, 90),
      r('hue', 'Color phase', -30, 30, 0, { unit: '°' }),
      r('phaseNoise', 'Color jitter', 0, 100, 15),
      r('blackLift', 'Black level', 0, 30, 4, { unit: '' }),
      r('whiteCrush', 'White crush', 0, 100, 20),
      r('generations', 'Dub generations', 1, 6, 1, { unit: '', hint: 'Copies of copies. Each generation softens, smears and adds noise.' }),
    ],
  },
  {
    id: 'noise',
    name: 'Tape noise',
    blurb: 'Grain, color blotches, snow and oxide dropouts.',
    params: [
      r('luma', 'Luma noise', 0, 100, 25),
      r('grain', 'Grain length', 1, 12, 4, { unit: 'px', step: 0.5 }),
      r('chroma', 'Color noise', 0, 100, 30),
      r('chromaSize', 'Color blotch size', 1, 40, 14, { unit: 'px' }),
      r('snow', 'Snow', 0, 100, 5),
      r('dropouts', 'Dropouts', 0, 100, 12),
      r('dropLen', 'Dropout length', 0, 100, 35),
      r('darkBias', 'Noise in shadows', 0, 100, 40),
      tog('animatePaused', 'Animate noise when paused', true),
    ],
  },
  {
    id: 'tracking',
    name: 'Tracking',
    blurb: 'Timing errors from the spinning heads: bands, jitter, skew and roll.',
    params: [
      r('tracking', 'Tracking error', 0, 100, 0),
      r('bandHeight', 'Band height', 0, 100, 30),
      r('bandSpeed', 'Band roll speed', -100, 100, 15),
      r('bands', 'Bands', 1, 3, 1, { unit: '' }),
      r('headSwitch', 'Head switching noise', 0, 100, 45),
      r('headLines', 'Head switching height', 2, 30, 8, { unit: 'lines' }),
      r('jitter', 'Line jitter', 0, 100, 18),
      r('wave', 'Horizontal wave', 0, 100, 10),
      r('waveFreq', 'Wave frequency', 0, 100, 30),
      r('skew', 'Top skew', 0, 100, 20),
      r('vJitter', 'Vertical jitter', 0, 100, 5),
      r('vRoll', 'Vertical roll', 0, 100, 0, { hint: 'Loses vertical hold so the picture rolls continuously.' }),
    ],
  },
  {
    id: 'damage',
    name: 'Tape damage',
    blurb: 'Creased, stretched and dirty tape. Push these for a tape that is falling apart.',
    params: [
      r('wear', 'Wear', 0, 100, 0, { hint: 'One knob for overall age: softer, noisier, paler.' }),
      r('crease', 'Crease', 0, 100, 0),
      r('creaseSpeed', 'Crease drift', -100, 100, 20),
      r('wrinkle', 'Tape stretch', 0, 100, 0),
      r('clog', 'Head clog', 0, 100, 0),
      r('colorFlicker', 'Color dropout flicker', 0, 100, 0),
    ],
  },
  {
    id: 'rf',
    name: 'Static & reception',
    blurb: 'Antenna and cable problems: snow, ghosts, interference and hum.',
    params: [
      r('signal', 'Signal strength', 0, 100, 100),
      r('staticMix', 'Static overlay', 0, 100, 0),
      r('staticSize', 'Static grain', 1, 6, 1.5, { unit: 'px', step: 0.25 }),
      r('ghost', 'Ghosting', 0, 100, 0),
      r('ghostDelay', 'Ghost distance', 0, 100, 30),
      r('interference', 'RF interference', 0, 100, 0),
      r('interfFreq', 'Interference pattern', 0, 100, 40),
      r('hum', 'Hum bars', 0, 100, 0),
      r('humSpeed', 'Hum bar speed', -100, 100, 20),
      r('composite', 'Dot crawl and rainbow', 0, 100, 0, { hint: 'Composite video cross-color on fine detail.' }),
      sel('lossStyle', 'Signal loss shows', ['Static', 'Blue screen', 'Black'], 'Static'),
    ],
  },
  {
    id: 'glitch',
    name: 'Glitch events',
    blurb: 'Random one-off failures. The same seed always gives the same events, in preview and export.',
    params: [
      r('rate', 'Events per minute', 0, 30, 4, { unit: '/min', step: 0.5 }),
      r('intensity', 'Intensity', 0, 100, 60),
      r('seed', 'Seed', 1, 999, 17, { unit: '' }),
      { id: 'types', label: 'Event types', type: 'multi', options: GLITCH_TYPES, def: ['tracking', 'chew', 'dropout', 'roll', 'color', 'jitter'] },
      tog('trackingOsd', 'Show tracking bar on slips', true),
    ],
  },
  {
    id: 'deck',
    name: 'VCR deck & OSD',
    blurb: 'On-screen text and how the deck looks when paused or searching.',
    params: [
      sel('modeText', 'Play and pause text', ['Off', '5 seconds', 'Always'], '5 seconds'),
      sel('counter', 'Counter', ['Off', 'Tape counter', 'Time remaining'], 'Off'),
      tog('speedLabel', 'Show tape speed', true),
      tog('date', 'Date stamp', false),
      txt('dateText', 'Date', 'DEC 24 1996'),
      txt('timeText', 'Time', '8:15:00 PM', { hint: 'Runs with the video when written as h:mm:ss.' }),
      sel('stampColor', 'Stamp color', ['White', 'Yellow', 'Green', 'Red'], 'White'),
      tog('rec', 'REC indicator', false),
      tog('channel', 'Channel number', false),
      r('channelNum', 'Channel', 2, 99, 3, { unit: '' }),
      txt('custom', 'Custom text', ''),
      r('osdScale', 'Text size', 1, 4, 2, { unit: 'x', step: 0.5 }),
      tog('osdShadow', 'Text outline', true),
      sel('pauseLook', 'Pause look', ['Clean', 'Noise bar', 'Shaky'], 'Noise bar'),
      tog('searchLook', 'Noise bars when searching', true),
      r('searchSpeed', 'Search speed', 2, 16, 5, { unit: 'x' }),
    ],
  },
  {
    id: 'picture',
    name: 'TV picture',
    blurb: 'The knobs on the front of the set.',
    params: [
      r('brightness', 'Brightness', -50, 50, 0, { unit: '' }),
      r('contrast', 'Contrast', 0, 200, 100),
      r('color', 'Color', 0, 200, 100),
      r('tint', 'Tint', -30, 30, 0, { unit: '°' }),
      r('sharpness', 'Sharpness', 0, 100, 20),
      r('temp', 'Color temperature', 5000, 10000, 6500, { unit: 'K', step: 100 }),
      r('gamma', 'Tube gamma', 1.8, 2.8, 2.4, { unit: '', step: 0.05 }),
    ],
  },
  {
    id: 'crt',
    name: 'CRT tube',
    blurb: 'Glass, phosphor and the shape of the screen.',
    params: [
      r('curvature', 'Curvature', 0, 100, 35),
      r('overscan', 'Overscan', 0, 15, 3, { step: 0.5 }),
      tog('wholePixel', 'Whole-pixel scanlines', false, { hint: 'Sizes the tube so every scanline is a whole number of screen pixels tall. Exact at the centre; curvature bends the rest.' }),
      r('corner', 'Corner rounding', 0, 100, 30),
      r('scanlines', 'Scanlines', 0, 100, 55),
      r('beam', 'Beam width', 0, 100, 50),
      r('beamBloom', 'Bright beam bloom', 0, 100, 45),
      sel('mask', 'Phosphor mask', ['None', 'Aperture grille', 'Slot mask', 'Shadow mask'], 'Slot mask'),
      r('maskStrength', 'Mask strength', 0, 100, 35),
      r('maskSize', 'Mask pitch', 1, 8, 3, { unit: 'px', step: 0.5, hint: 'Measured on a 1080 line output.' }),
      r('convergence', 'Convergence error', 0, 100, 20),
      r('halation', 'Halation', 0, 100, 25),
      r('diffusion', 'Glass diffusion', 0, 100, 15),
      r('persistence', 'Phosphor trails', 0, 100, 15),
      r('interlace', 'Interlace combing', 0, 100, 0),
      r('flicker', 'Flicker', 0, 100, 10),
      r('vignette', 'Vignette', 0, 100, 30),
      r('reflection', 'Glass reflection', 0, 100, 15),
      sel('bezel', 'Bezel', ['None', 'Black plastic', 'Grey plastic'], 'Black plastic'),
      r('bezelSize', 'Bezel size', 0, 100, 40),
    ],
  },
  {
    id: 'audio',
    name: 'Audio',
    blurb: 'Linear VHS audio: hiss, wobble, a narrow band and a little hum.',
    params: [
      r('volume', 'Volume', 0, 150, 100),
      r('hiss', 'Tape hiss', 0, 100, 25),
      r('wow', 'Wow', 0, 100, 20, { hint: 'Slow pitch drift.' }),
      r('flutter', 'Flutter', 0, 100, 20, { hint: 'Fast pitch wobble.' }),
      r('tone', 'Treble cut', 0, 100, 45),
      r('bass', 'Bass cut', 0, 100, 20),
      r('hum', 'Mains hum', 0, 100, 5),
      sel('humFreq', 'Hum frequency', ['50 Hz', '60 Hz'], '60 Hz'),
      r('drive', 'Saturation', 0, 100, 20),
      tog('mono', 'Mono', true),
      r('dropDips', 'Dips on dropouts', 0, 100, 50),
      r('glitchStatic', 'Static on glitches', 0, 100, 60),
    ],
  },
];

export const MODULE_DEFAULT_ON = { glitch: false };

export function defaultValues() {
  const v = {};
  for (const m of MODULES) {
    v[m.id] = { enabled: m.fixed ? true : MODULE_DEFAULT_ON[m.id] !== false };
    for (const p of m.params) v[m.id][p.id] = Array.isArray(p.def) ? [...p.def] : p.def;
  }
  return v;
}

export function findParam(moduleId, paramId) {
  const m = MODULES.find((x) => x.id === moduleId);
  return m && m.params.find((p) => p.id === paramId);
}

// Merge a partial preset over the defaults so presets only list what they change.
export function applyPartial(partial) {
  const v = defaultValues();
  for (const [mid, vals] of Object.entries(partial || {})) {
    if (!v[mid]) continue;
    for (const [k, val] of Object.entries(vals)) {
      if (k === 'enabled' || findParam(mid, k)) v[mid][k] = Array.isArray(val) ? [...val] : val;
    }
  }
  return v;
}

const OFF = { enabled: false };

export const BUILTIN_PRESETS = [
  {
    name: 'Bypass',
    note: 'Untouched source',
    values: { vhs: OFF, noise: OFF, tracking: OFF, damage: OFF, rf: OFF, glitch: OFF, deck: OFF, picture: OFF, crt: OFF, audio: OFF },
  },
  { name: 'Rental copy', note: 'A decent SP tape on a decent TV', values: {} },
  {
    name: 'Taped off TV',
    note: 'LP recording from an antenna',
    values: {
      vhs: { speed: 'LP', lumaRes: 35, chromaRes: 18, chromaShift: 4, saturation: 85, edge: 45 },
      noise: { luma: 35, chroma: 40, snow: 14 },
      tracking: { headSwitch: 60, jitter: 22, skew: 30 },
      rf: { signal: 72, ghost: 22, ghostDelay: 35, composite: 45, interference: 8 },
      deck: { modeText: '5 seconds' },
    },
  },
  {
    name: 'Worn out rental',
    note: 'Watched a thousand times',
    values: {
      vhs: { lumaRes: 32, chromaRes: 15, chromaShift: 5, saturation: 72, phaseNoise: 30, whiteCrush: 35 },
      noise: { luma: 45, chroma: 55, snow: 18, dropouts: 45, dropLen: 50 },
      tracking: { tracking: 22, bandHeight: 35, bandSpeed: 10, jitter: 30, headSwitch: 65, skew: 35 },
      damage: { wear: 55, colorFlicker: 10 },
      glitch: { enabled: true, rate: 6, intensity: 55, types: ['tracking', 'dropout', 'color', 'jitter'] },
      audio: { hiss: 40, wow: 35, flutter: 30, tone: 60 },
    },
  },
  {
    name: 'Fifth-gen dub',
    note: 'A copy of a copy of a copy',
    values: {
      vhs: { speed: 'LP', generations: 5, lumaRes: 40, chromaRes: 12, edge: 50, saturation: 70, chromaShift: 6 },
      noise: { luma: 35, chroma: 45, snow: 10, dropouts: 20 },
      tracking: { jitter: 26, headSwitch: 55 },
      rf: { ghost: 12, ghostDelay: 22 },
      audio: { hiss: 45, tone: 70, drive: 35 },
    },
  },
  {
    name: 'Home camcorder',
    note: 'Birthday party, 1996',
    values: {
      vhs: { lumaRes: 55, chromaRes: 32, chromaShift: 2, saturation: 105, edge: 40 },
      noise: { luma: 22, chroma: 25 },
      tracking: { jitter: 14, headSwitch: 40 },
      deck: { modeText: 'Off', date: true, dateText: 'JUN 14 1996', timeText: '4:32:10 PM', stampColor: 'White', osdScale: 1.5 },
      crt: { curvature: 25 },
      audio: { hiss: 30, hum: 10 },
    },
  },
  {
    name: 'Chewed tape',
    note: 'Pulled back out of the deck',
    values: {
      vhs: { lumaRes: 35, chromaRes: 15, saturation: 70, phaseNoise: 35 },
      noise: { luma: 40, chroma: 50, dropouts: 55, dropLen: 60, snow: 15 },
      tracking: { tracking: 35, bandHeight: 45, jitter: 40, skew: 45, wave: 35 },
      damage: { wear: 40, crease: 70, creaseSpeed: 30, wrinkle: 55, colorFlicker: 35 },
      glitch: { enabled: true, rate: 14, intensity: 85, types: ['tracking', 'chew', 'dropout', 'roll', 'clog', 'color', 'jitter'] },
      audio: { wow: 70, flutter: 55, hiss: 45, dropDips: 80 },
    },
  },
  {
    name: 'Bad tracking',
    note: 'Somebody find the tracking knob',
    values: {
      tracking: { tracking: 70, bands: 2, bandSpeed: 25, bandHeight: 45, headSwitch: 80, headLines: 12, jitter: 35, skew: 50 },
      noise: { luma: 30, dropouts: 25 },
      glitch: { enabled: true, rate: 8, intensity: 70, types: ['tracking', 'jitter', 'roll'] },
      audio: { glitchStatic: 75, wow: 30 },
    },
  },
  {
    name: 'Late night static',
    note: 'Weak UHF station at 3 AM',
    values: {
      vhs: { enabled: false },
      tracking: { headSwitch: 0, jitter: 30, skew: 10 },
      noise: { luma: 20, chroma: 35 },
      rf: { signal: 30, staticMix: 22, ghost: 38, ghostDelay: 45, hum: 40, humSpeed: 12, interference: 30, composite: 40 },
      picture: { color: 70 },
      deck: { channel: true, channelNum: 47, modeText: 'Off' },
      audio: { hiss: 70, hum: 30, tone: 55 },
    },
  },
  {
    name: 'Arcade monitor',
    note: '240p on a chunky arcade tube',
    values: {
      input: { lines: '240' },
      vhs: OFF, noise: OFF, tracking: OFF, damage: OFF, rf: OFF, glitch: OFF, deck: OFF, audio: OFF,
      picture: { sharpness: 10, contrast: 110, color: 115 },
      crt: { curvature: 45, scanlines: 85, beam: 40, beamBloom: 60, mask: 'Shadow mask', maskStrength: 50, maskSize: 3.5, halation: 30, convergence: 25, bezelSize: 30 },
    },
  },
  {
    name: 'Console on composite',
    note: 'Pixel art through a composite cable',
    values: {
      input: { pixelArt: true },
      vhs: OFF, noise: OFF, tracking: OFF, damage: OFF, glitch: OFF, deck: OFF, audio: OFF,
      rf: { composite: 65 },
      picture: { sharpness: 15, color: 110 },
      crt: { curvature: 25, overscan: 0, wholePixel: true, scanlines: 70, beam: 45, beamBloom: 45, mask: 'Slot mask', maskStrength: 45, maskSize: 3, halation: 10, convergence: 10, bezelSize: 20 },
    },
  },
  {
    name: 'Console via RGB',
    note: 'Pixel art over RGB on a sharp tube',
    values: {
      input: { pixelArt: true },
      vhs: OFF, noise: OFF, tracking: OFF, damage: OFF, rf: OFF, glitch: OFF, deck: OFF, audio: OFF,
      picture: { sharpness: 25 },
      crt: { curvature: 0, overscan: 0, wholePixel: true, scanlines: 90, beam: 30, beamBloom: 35, mask: 'Aperture grille', maskStrength: 50, maskSize: 2.5, halation: 0, diffusion: 0, convergence: 0, bezel: 'None', vignette: 10 },
    },
  },
  {
    name: 'Studio monitor',
    note: 'A sharp broadcast reference tube',
    values: {
      vhs: OFF, noise: OFF, tracking: OFF, damage: OFF, rf: OFF, glitch: OFF, deck: OFF, audio: OFF,
      crt: { curvature: 12, overscan: 0, corner: 12, scanlines: 70, beam: 35, beamBloom: 35, mask: 'Aperture grille', maskStrength: 45, maskSize: 2.5, convergence: 0, halation: 12, diffusion: 5, vignette: 10, flicker: 0, bezel: 'Grey plastic', bezelSize: 30 },
    },
  },
  {
    name: 'Found footage',
    note: 'The tape nobody should have played',
    values: {
      vhs: { generations: 3, saturation: 25, lumaRes: 38, chromaRes: 15 },
      noise: { luma: 50, chroma: 30, dropouts: 30, snow: 20, darkBias: 70 },
      tracking: { tracking: 30, bandSpeed: -20, jitter: 32, skew: 40, headSwitch: 70 },
      damage: { wear: 45 },
      rf: { hum: 45, humSpeed: -15 },
      picture: { contrast: 120, brightness: -8 },
      glitch: { enabled: true, rate: 10, intensity: 80, types: ['tracking', 'loss', 'roll', 'clog', 'jitter'] },
      deck: { counter: 'Tape counter', date: true, dateText: 'OCT 31 1997', timeText: '11:58:40 PM', modeText: 'Off', osdScale: 1.5 },
      audio: { hiss: 55, hum: 35, wow: 40 },
    },
  },
  {
    name: 'Broken TV',
    note: 'Needs a smack on the side',
    values: {
      crt: { curvature: 60, convergence: 80, flicker: 50, halation: 40, vignette: 50 },
      tracking: { vRoll: 6 },
      rf: { hum: 50, interference: 40, ghost: 20 },
      picture: { color: 60, tint: 12, brightness: 6 },
      deck: { channel: true, channelNum: 12 },
    },
  },
];
