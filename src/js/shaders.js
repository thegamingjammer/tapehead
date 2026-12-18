// GLSL for the signal chain. Texture space has v = 0 at the bottom; "line" counts from the top.

export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;

uint hashu(uint x) {
  x ^= x >> 16; x *= 0x7feb352dU;
  x ^= x >> 15; x *= 0x846ca68bU;
  x ^= x >> 16;
  return x;
}
float h1(int a) { return float(hashu(uint(a) + 0x9e3779b9U)) / 4294967295.0; }
float h2(int a, int b) { return float(hashu(uint(a) * 0x27d4eb2dU ^ hashu(uint(b) + 0x165667b1U))) / 4294967295.0; }
float h3(int a, int b, int c) {
  return float(hashu(uint(a) * 0x8da6b343U ^ hashu(uint(b) * 0xd8163841U ^ hashu(uint(c) + 0xcb1ab31fU)))) / 4294967295.0;
}
float vn1(float x, int s) {
  float i = floor(x); float f = fract(x);
  float u = f * f * (3.0 - 2.0 * f);
  return mix(h2(int(i), s), h2(int(i) + 1, s), u);
}
const mat3 RGB2YIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
const mat3 YIQ2RGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
const float TAU = 6.28318530718;
`;

/* 1. Source into the signal raster, converted to YIQ. */
export const ENCODE = COMMON + `
uniform sampler2D uSrc;
uniform vec2 uSrcSize;
uniform float uOutAspect;
uniform int uFit;
uniform float uZoom;
uniform float uGain;
uniform float uHasSrc;
uniform float uPix;
uniform vec2 uArtSize;
uniform vec2 uCell;
uniform vec2 uOrigin;
uniform float uSpread;

vec3 artPixel(vec2 f) {
  vec2 cell = min(floor(f * uArtSize), uArtSize - 1.0);
  vec2 s = uOrigin + (cell + 0.5) * uCell;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return vec3(0.0);
  vec3 acc = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      acc += textureLod(uSrc, clamp(s + vec2(float(i), float(j)) * uCell * uSpread, 0.0, 1.0), 0.0).rgb;
    }
  }
  return acc / 9.0;
}

void main() {
  if (uPix > 0.5) {
    vec3 px = uHasSrc > 0.5 ? artPixel(vec2(vUv.x, 1.0 - vUv.y)) : vec3(0.0);
    outColor = vec4(RGB2YIQ * clamp(px * uGain, 0.0, 1.0), 0.0);
    return;
  }
  vec2 c = vec2(vUv.x, 1.0 - vUv.y) - 0.5;
  float srcAspect = uSrcSize.x / max(uSrcSize.y, 1.0);
  vec2 sc = vec2(1.0);
  if (uFit == 0) {
    if (srcAspect > uOutAspect) sc.x = uOutAspect / srcAspect; else sc.y = srcAspect / uOutAspect;
  } else if (uFit == 1) {
    if (srcAspect > uOutAspect) sc.y = srcAspect / uOutAspect; else sc.x = uOutAspect / srcAspect;
  }
  vec2 s = c * sc / uZoom + 0.5;
  vec3 rgb = vec3(0.0);
  if (uHasSrc > 0.5 && s.x >= 0.0 && s.y >= 0.0 && s.x <= 1.0 && s.y <= 1.0) rgb = texture(uSrc, s).rgb;
  rgb = clamp(rgb * uGain, 0.0, 1.0);
  outColor = vec4(RGB2YIQ * rgb, 0.0);
}`;

/* 2. Composite video: modulate chroma onto a subcarrier and decode it again with simple filters.
   Fine luma detail leaks into color (rainbows) and color edges leak into luma (dot crawl). */
export const COMPOSITE = COMMON + `
uniform sampler2D uIn;
uniform vec2 uSize;
uniform float uFreq;
uniform int uFrame;
uniform float uAmount;

float phaseAt(float px, float line) {
  return TAU * uFreq * px + 3.14159265 * (line + float(uFrame));
}

void main() {
  vec4 src = texture(uIn, vUv);
  float line = floor((1.0 - vUv.y) * uSize.y);
  float px0 = vUv.x * uSize.x;
  float period = 1.0 / uFreq;
  float ySum = 0.0, yW = 0.0;
  vec2 cSum = vec2(0.0);
  float cW = 0.0;
  for (int i = -8; i <= 8; i++) {
    float off = float(i) * period / 8.0;
    float px = px0 + off;
    vec3 s = texture(uIn, vec2(px / uSize.x, vUv.y)).rgb;
    float ph = phaseAt(floor(px), line);
    float comp = s.r + s.g * cos(ph) + s.b * sin(ph);
    float wl = abs(float(i)) <= 4.0 ? 1.0 : 0.0;
    ySum += comp * wl; yW += wl;
    float wc = 1.0 - abs(float(i)) / 9.0;
    cSum += vec2(comp * cos(ph), comp * sin(ph)) * 2.0 * wc;
    cW += wc;
  }
  vec3 dec = vec3(ySum / yW, cSum / cW);
  outColor = vec4(mix(src.rgb, dec, uAmount), src.a);
}`;

/* 3. Tape playback: per-line timing errors, then the narrow luma and chroma bandwidth,
   edge enhancement halos and highlight streaking. Run once per dub generation. */
export const TAPE = COMMON + `
uniform sampler2D uIn;
uniform vec2 uSize;
uniform int uFrame;
uniform float uTime;
uniform float uFirst;
uniform float uSigL;
uniform float uSigC;
uniform float uSigW;
uniform float uSharp;
uniform float uSmear;
uniform float uChromaShift;
uniform float uHueRot;
uniform float uPhaseNoise;
uniform float uSat;
uniform float uGenNoise;
uniform float uJitter;
uniform float uWave;
uniform float uWaveFreq;
uniform float uSkew;
uniform float uHeadSwitch;
uniform float uHeadLines;
uniform float uTracking;
uniform float uBandH;
uniform float uBandPos;
uniform int uBands;
uniform float uCrease;
uniform float uCreasePos;
uniform float uWrinkle;
uniform float uVShift;
uniform float uVBlank;
uniform float uXScale;

void main() {
  float lineF = (1.0 - vUv.y) * uSize.y;
  float dx = 0.0;
  float damage = 0.0;
  float srcV = vUv.y;
  int line = int(floor(lineF));

  if (uFirst > 0.5) {
    float total = uSize.y + uVBlank;
    float rolled = mod(lineF + uVShift, total);
    if (rolled >= uSize.y) {
      float k = (rolled - uSize.y) / uVBlank;
      float sync = step(0.35, k) * step(k, 0.6);
      outColor = vec4(mix(0.02, -0.04, sync), 0.0, 0.0, 0.25);
      return;
    }
    srcV = 1.0 - rolled / uSize.y;
    line = int(floor(rolled));
    float fl = float(line);

    dx += uJitter * 0.004 * (h3(line, uFrame, 11) - 0.5) * 2.0;
    dx += uJitter * 0.0015 * (vn1(fl * 0.08 + float(uFrame) * 0.7, 13) - 0.5);
    dx += uWave * sin(fl * uWaveFreq + uTime * 2.3) * (0.65 + 0.35 * sin(uTime * 0.7 + fl * 0.011));

    float topT = clamp(1.0 - fl / (uSize.y * 0.085), 0.0, 1.0);
    dx += uSkew * 0.035 * topT * topT * (0.75 + 0.25 * vn1(uTime * 3.0, 5));

    float fromBottom = uSize.y - fl;
    if (fromBottom < uHeadLines) {
      float k = 1.0 - fromBottom / uHeadLines;
      dx += uHeadSwitch * (0.02 + 0.05 * h2(uFrame, 3)) * (0.4 + 0.6 * k) + uHeadSwitch * 0.01 * (h3(line, uFrame, 4) - 0.5);
      damage = max(damage, uHeadSwitch * (0.35 + 0.65 * k));
    }

    for (int b = 0; b < 3; b++) {
      if (b >= uBands) break;
      float span = uSize.y + uBandH * 2.0;
      float center = fract(uBandPos + float(b) * 0.37) * span - uBandH;
      float d = abs(fl - center) / max(uBandH, 1.0);
      if (d < 1.0) {
        float k = 1.0 - d;
        k = k * k * (3.0 - 2.0 * k);
        float tear = (h3(line / 2, uFrame, 17 + b) - 0.35) * 0.07 + 0.02 * sin(fl * 0.45 + uTime * 30.0);
        dx += uTracking * k * tear;
        damage = max(damage, clamp(uTracking, 0.0, 1.5) * k);
      }
    }

    if (uCrease > 0.0) {
      float cy = uCreasePos * (uSize.y + 60.0) - 30.0;
      float d = (fl - cy) / (18.0 + 30.0 * uCrease);
      float k = exp(-d * d * 2.0);
      dx += uCrease * k * (0.03 * sin(fl * 0.9 + uTime * 23.0) + 0.04 * (h3(line, uFrame, 31) - 0.5));
      damage = max(damage, uCrease * k * 0.9);
    }

    if (uWrinkle > 0.0) {
      dx += uWrinkle * 0.012 * sin(fl * 0.031 + uTime * 1.9) * sin(uTime * 0.83 + fl * 0.004);
    }
  } else {
    damage = texture(uIn, vUv).a;
  }

  float x = (vUv.x - 0.5) * uXScale + 0.5 + dx;
  float v = srcV;

  float yA = 0.0, wA = 0.0;
  vec2 cA = vec2(0.0);
  float wC = 0.0;
  float yWide = 0.0, wW = 0.0;
  float smear = 0.0;
  for (int i = -12; i <= 12; i++) {
    float fi = float(i) / 12.0;
    float g = exp(-0.5 * (2.5 * fi) * (2.5 * fi));
    float xl = x + fi * 2.5 * uSigL;
    float inL = step(0.0, xl) * step(xl, 1.0);
    yA += texture(uIn, vec2(xl, v)).r * inL * g;
    wA += g;
    float xc = x - uChromaShift + fi * 2.5 * uSigC;
    float inC = step(0.0, xc) * step(xc, 1.0);
    cA += texture(uIn, vec2(xc, v)).gb * inC * g;
    wC += g;
    if (i <= 0) {
      float xw = x + fi * 3.0 * uSigW;
      float inW = step(0.0, xw) * step(xw, 1.0);
      float yw = texture(uIn, vec2(xw, v)).r * inW;
      float gw = exp(fi * 3.0);
      yWide += yw * gw;
      wW += gw;
      smear = max(smear, (yw - 0.62) * exp(fi * 4.0));
    }
  }
  float Y = yA / wA;
  vec2 C = cA / wC;
  float Yw = yWide / wW;
  Y += uSharp * (Y - Yw);
  Y += uSmear * max(smear, 0.0);

  float ang = uHueRot + uPhaseNoise * (h3(line, uFrame, 23) - 0.5) * 0.7 + uPhaseNoise * 0.25 * (vn1(float(line) * 0.05 + uTime, 29) - 0.5);
  float ca = cos(ang), sa = sin(ang);
  C = vec2(C.x * ca - C.y * sa, C.x * sa + C.y * ca) * uSat;

  if (uGenNoise > 0.0) {
    int px = int(x * uSize.x / 3.0);
    Y += uGenNoise * (h3(px, line, uFrame * 7 + 3) - 0.5);
    C += uGenNoise * 0.5 * vec2(h3(px / 4, line, uFrame + 101) - 0.5, h3(px / 4, line, uFrame + 202) - 0.5);
  }

  float edge = smoothstep(-0.004, 0.0, x) * smoothstep(1.004, 1.0, x);
  outColor = vec4(Y * edge, C * edge, damage);
}`;

/* 4. Damage, noise, reception and the TV's own adjustments. Ends in gamma-encoded RGB. */
export const DAMAGE = COMMON + `
uniform sampler2D uIn;
uniform sampler2D uOsd;
uniform vec2 uSize;
uniform int uFrame;
uniform float uTime;
uniform float uChromaDrop;
uniform float uChromaSmear;
uniform float uGhost;
uniform float uGhostDelay;
uniform float uHum;
uniform float uHumPhase;
uniform float uInterf;
uniform float uInterfFreq;
uniform float uLumaNoise;
uniform float uGrain;
uniform float uChromaNoise;
uniform float uChromaSize;
uniform float uSnow;
uniform float uDropRate;
uniform float uDropLen;
uniform float uDarkBias;
uniform float uStatic;
uniform float uStaticSize;
uniform float uClog;
uniform float uLoss;
uniform int uLossStyle;
uniform float uColorKeep;
uniform float uBlackLift;
uniform float uWhiteCrush;
uniform float uBright;
uniform float uContrast;
uniform float uColor;
uniform float uTint;
uniform float uTvSharp;
uniform float uOsdOn;

float staticAt(vec2 px, int f, float size) {
  ivec2 cell = ivec2(floor(px.x / (size * 1.6)), floor(px.y / size));
  float n = h3(cell.x, cell.y, f * 3 + 1);
  float n2 = h3(cell.x / 3, cell.y, f * 3 + 2);
  return clamp(mix(n, n2, 0.3) * 1.15 - 0.08, 0.0, 1.0);
}

void main() {
  float lineF = (1.0 - vUv.y) * uSize.y;
  int line = int(floor(lineF));
  float pxF = vUv.x * uSize.x;
  vec2 texel = 1.0 / uSize;

  vec4 s = texture(uIn, vUv);
  float Y = s.r;
  float dmg = s.a;

  float drop = uChromaDrop * texel.y;
  vec2 C0 = texture(uIn, vUv + vec2(0.0, drop)).gb;
  vec2 C1 = texture(uIn, vUv + vec2(0.0, drop + texel.y)).gb;
  vec2 C2 = texture(uIn, vUv + vec2(0.0, drop + texel.y * 2.0)).gb;
  vec2 C = mix(C0, (C0 + C1 + C2 * 0.5) / 2.5, uChromaSmear);

  if (uTvSharp > 0.0) {
    float yl = texture(uIn, vUv - vec2(texel.x * 1.5, 0.0)).r;
    float yr = texture(uIn, vUv + vec2(texel.x * 1.5, 0.0)).r;
    Y += uTvSharp * (Y - 0.5 * (yl + yr)) * 1.4;
  }

  if (uGhost > 0.0) {
    float g1 = texture(uIn, vUv - vec2(uGhostDelay, 0.0)).r;
    float g2 = texture(uIn, vUv - vec2(uGhostDelay * 2.3, 0.0)).r;
    Y += uGhost * ((g1 - 0.35) * 0.55 + (g2 - 0.35) * 0.22);
  }

  if (uHum > 0.0) {
    float h = 0.5 + 0.5 * sin(TAU * (lineF / uSize.y - uHumPhase));
    Y = Y * (1.0 - uHum * 0.32 * h) + uHum * 0.03 * (1.0 - h);
  }

  if (uInterf > 0.0) {
    float f = mix(0.15, 1.2, uInterfFreq);
    float p = pxF * f + lineF * f * 1.7 + uTime * 41.0;
    float beat = 0.6 + 0.4 * sin(lineF * 0.021 + uTime * 1.3);
    Y += uInterf * 0.09 * sin(p) * beat;
    C += uInterf * 0.03 * vec2(sin(p * 0.5 + 1.0), cos(p * 0.5)) * beat;
  }

  float dark = 1.0 + uDarkBias * (1.0 - clamp(Y, 0.0, 1.0)) * 1.4;
  if (uLumaNoise > 0.0) {
    float gx = pxF / uGrain;
    float n = mix(h3(int(floor(gx)), line, uFrame), h3(int(floor(gx)) + 1, line, uFrame), smoothstep(0.0, 1.0, fract(gx)));
    float fine = h3(int(pxF), line, uFrame + 911);
    Y += uLumaNoise * 0.16 * ((n - 0.5) * 1.6 + (fine - 0.5) * 0.5) * dark;
  }

  if (uChromaNoise > 0.0) {
    float cx = pxF / uChromaSize;
    int ly = line / 2;
    float a = mix(h3(int(floor(cx)), ly, uFrame + 31), h3(int(floor(cx)) + 1, ly, uFrame + 31), smoothstep(0.0, 1.0, fract(cx)));
    float b = mix(h3(int(floor(cx)), ly, uFrame + 57), h3(int(floor(cx)) + 1, ly, uFrame + 57), smoothstep(0.0, 1.0, fract(cx)));
    C += uChromaNoise * 0.13 * vec2(a - 0.5, b - 0.5) * 2.0 * dark;
  }

  if (uSnow > 0.0) {
    int cell = int(pxF / (2.0 + 4.0 * h2(line, uFrame)));
    float r = h3(cell, line, uFrame + 77);
    if (r > 1.0 - uSnow * 0.018) {
      Y = mix(Y, 0.85 + 0.15 * h1(cell), 0.9);
      C *= 0.3;
    }
  }

  float dropR = h3(line, uFrame, 41);
  if (dropR < uDropRate * 0.025) {
    float x0 = h3(line, uFrame, 42);
    float len = (0.01 + 0.35 * h3(line, uFrame, 43) * h3(line, uFrame, 44)) * (0.3 + 1.4 * uDropLen);
    float u = (vUv.x - x0) / len;
    if (u >= 0.0 && u <= 1.0) {
      float white = step(0.25, h3(line, uFrame, 45));
      float tail = 1.0 - smoothstep(0.7, 1.0, u);
      float sparkle = h3(int(pxF * 0.5), line, uFrame + 46);
      float val = white > 0.5 ? 0.82 + 0.18 * sparkle : 0.04 + 0.08 * sparkle;
      Y = mix(Y, val, tail * 0.95);
      C *= 1.0 - tail;
    }
  }

  if (dmg > 0.001) {
    int seg = int(pxF / (3.0 + 18.0 * h2(line, uFrame + 5)));
    float r = h3(seg, line, uFrame + 61);
    float streak = step(1.0 - dmg * 0.45, r);
    float n = h3(int(pxF), line, uFrame + 62);
    Y = mix(Y, Y * 0.6 + n * 0.5, clamp(dmg * 0.45, 0.0, 0.8));
    Y = mix(Y, 0.9 + 0.1 * n, streak * 0.9);
    C *= 1.0 - clamp(dmg * 0.75, 0.0, 1.0);
  }

  float st = staticAt(vec2(pxF, lineF), uFrame, uStaticSize);
  if (uStatic > 0.0) {
    Y = mix(Y, st, clamp(uStatic, 0.0, 1.0));
    C *= 1.0 - clamp(uStatic, 0.0, 1.0);
  }

  if (uClog > 0.0) {
    float k = clamp(uClog, 0.0, 1.0);
    Y = mix(Y, st * 0.85 + Y * 0.22, k);
    C *= 1.0 - k;
  }

  C *= uColorKeep;

  Y = uBlackLift + Y * (1.0 - uBlackLift);
  float knee = 1.0 - uWhiteCrush * 0.3;
  if (Y > knee) Y = knee + (Y - knee) * (1.0 - uWhiteCrush * 0.85);

  Y = (Y - 0.5) * uContrast + 0.5 + uBright;
  float tc = cos(uTint), ts = sin(uTint);
  C = vec2(C.x * tc - C.y * ts, C.x * ts + C.y * tc) * uColor;

  vec3 rgb = YIQ2RGB * vec3(Y, C);

  if (uLoss > 0.0) {
    vec3 lossCol = uLossStyle == 0 ? vec3(st) : uLossStyle == 1 ? vec3(0.05, 0.12, 0.78) : vec3(0.0);
    rgb = mix(rgb, lossCol, clamp(uLoss, 0.0, 1.0));
  }

  if (uOsdOn > 0.5) {
    vec4 osd = texture(uOsd, vec2(vUv.x, 1.0 - vUv.y));
    rgb = mix(rgb, osd.rgb, osd.a);
  }

  outColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;

/* 5. Phosphor persistence and interlace combing, against the previous output. */
export const TEMPORAL = COMMON + `
uniform sampler2D uCur;
uniform sampler2D uPrev;
uniform vec2 uSize;
uniform float uPersist;
uniform float uInterlace;
uniform int uField;
uniform float uReset;

void main() {
  vec3 cur = texture(uCur, vUv).rgb;
  if (uReset > 0.5) { outColor = vec4(cur, 1.0); return; }
  vec3 prev = texture(uPrev, vUv).rgb;
  int line = int(floor((1.0 - vUv.y) * uSize.y));
  vec3 o = cur;
  if (uInterlace > 0.0 && (line & 1) != uField) o = mix(cur, prev, uInterlace);
  o = max(o, prev * uPersist);
  outColor = vec4(o, 1.0);
}`;

/* 6. Separable blur for halation. */
export const BLUR = COMMON + `
uniform sampler2D uIn;
uniform vec2 uStep;
void main() {
  vec3 acc = texture(uIn, vUv).rgb * 0.2270270270;
  acc += texture(uIn, vUv + uStep * 1.3846153846).rgb * 0.3162162162;
  acc += texture(uIn, vUv - uStep * 1.3846153846).rgb * 0.3162162162;
  acc += texture(uIn, vUv + uStep * 3.2307692308).rgb * 0.0702702703;
  acc += texture(uIn, vUv - uStep * 3.2307692308).rgb * 0.0702702703;
  outColor = vec4(acc, 1.0);
}`;

/* 7. The tube: curvature, beam scanlines, phosphor mask, halation, glass and bezel. */
export const CRT = COMMON + `
uniform sampler2D uImg;
uniform sampler2D uGlow;
uniform sampler2D uRaw;
uniform vec2 uSigSize;
uniform vec2 uOutSize;
uniform vec2 uRawSize;
uniform float uFrameAspect;
uniform int uRawFit;
uniform float uRawZoom;
uniform float uRawOk;
uniform float uCrtOn;
uniform float uCurv;
uniform float uOverscan;
uniform float uIntScale;
uniform float uPixShift;
uniform float uCorner;
uniform float uScan;
uniform float uBeam;
uniform float uBloomW;
uniform int uMask;
uniform float uMaskStr;
uniform float uMaskPx;
uniform float uConv;
uniform float uHalation;
uniform float uDiffusion;
uniform float uVignette;
uniform float uFlicker;
uniform float uReflection;
uniform int uBezel;
uniform float uBezelSize;
uniform float uGamma;
uniform vec3 uTemp;
uniform float uSplit;
uniform float uPowerX;
uniform float uPowerY;
uniform float uPowerGlow;
uniform int uFrame;

vec3 toLin(vec3 c) { return pow(max(c, 0.0), vec3(uGamma)); }

float roundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 rawAt(vec2 st) {
  vec2 c = vec2(st.x, 1.0 - st.y) - 0.5;
  float srcAspect = uRawSize.x / max(uRawSize.y, 1.0);
  vec2 sc = vec2(1.0);
  if (uRawFit == 0) {
    if (srcAspect > uFrameAspect) sc.x = uFrameAspect / srcAspect; else sc.y = srcAspect / uFrameAspect;
  } else if (uRawFit == 1) {
    if (srcAspect > uFrameAspect) sc.y = srcAspect / uFrameAspect; else sc.x = uFrameAspect / srcAspect;
  }
  vec2 s = c * sc / uRawZoom + 0.5;
  if (uRawOk < 0.5 || s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return vec3(0.0);
  return texture(uRaw, s).rgb;
}

vec3 beamChannel(vec2 t) {
  float ly = (1.0 - t.y) * uSigSize.y - 0.5;
  float l0 = floor(ly);
  float f = ly - l0;
  vec3 acc = vec3(0.0);
  float base = mix(0.15, 0.31, uBeam);
  for (int k = 0; k < 2; k++) {
    float l = l0 + float(k);
    float d = k == 0 ? f : 1.0 - f;
    vec3 c = toLin(texture(uImg, vec2(t.x, 1.0 - (l + 0.5) / uSigSize.y)).rgb);
    vec3 sig = base + uBloomW * 0.13 * sqrt(c);
    vec3 g = exp(-0.5 * (d * d) / (sig * sig)) / mix(vec3(1.0), sig * 2.5066, 0.8);
    acc += c * g;
  }
  return acc;
}

vec3 triadColor(int col, float lo) {
  return col == 0 ? vec3(1.0, lo, lo) : col == 1 ? vec3(lo, 1.0, lo) : vec3(lo, lo, 1.0);
}

vec3 maskAt(vec2 frag) {
  float s = max(1.0, floor(uMaskPx / 3.0 + 0.5));
  vec2 p = floor(frag / s);
  float lo = 1.0 - uMaskStr;
  vec3 m = vec3(1.0);
  if (uMask == 1) {
    m = triadColor(int(mod(p.x, 3.0)), lo);
  } else if (uMask == 2) {
    m = triadColor(int(mod(p.x, 3.0)), lo);
    float triad = floor(p.x / 3.0);
    float row = mod(p.y + mod(triad, 2.0) * 2.0, 4.0);
    if (row < 0.5) m *= mix(1.0, lo, 0.9);
  } else if (uMask == 3) {
    float pair = floor(p.y / 2.0);
    m = triadColor(int(mod(p.x + mod(pair, 2.0) * 1.0 + pair * 0.0, 3.0)), lo);
    if (mod(p.y, 2.0) > 0.5) m *= mix(1.0, lo, 0.55);
  }
  return m;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uOutSize;
  float outAspect = uOutSize.x / uOutSize.y;
  vec2 p = uv - 0.5;
  if (outAspect > uFrameAspect) p.x *= outAspect / uFrameAspect; else p.y *= uFrameAspect / outAspect;
  p.y += uPixShift;
  p *= uIntScale;

  float bz = uCrtOn > 0.5 ? uBezelSize : 0.0;
  p *= 1.0 + bz;

  vec2 q = p / vec2(uPowerX, uPowerY);
  vec2 cc = q;
  float k = uCrtOn > 0.5 ? uCurv : 0.0;
  vec2 ca = cc * vec2(uFrameAspect / 1.3333, 1.0);
  float r2 = dot(ca, ca);
  cc *= 1.0 + k * r2;
  cc /= 1.0 + k * 0.42;
  cc *= 1.0 - (uCrtOn > 0.5 ? uOverscan : 0.0);
  vec2 t = cc + 0.5;

  vec2 asp = vec2(uFrameAspect, 1.0);
  float rad = uCrtOn > 0.5 ? uCorner : 0.0;
  float sd = roundedBox((t - 0.5) * asp, 0.5 * asp, rad);
  float aa = 1.5 / uOutSize.y;
  float inside = 1.0 - smoothstep(-aa, aa, sd);

  vec3 col = vec3(0.0);

  if (uSplit > 0.0 && uv.x < uSplit) {
    vec2 tr = p + 0.5;
    vec3 raw = (tr.x >= 0.0 && tr.y >= 0.0 && tr.x <= 1.0 && tr.y <= 1.0) ? rawAt(tr) : vec3(0.0);
    outColor = vec4(raw, 1.0);
    return;
  }

  if (inside > 0.0) {
    vec3 lin;
    if (uCrtOn > 0.5) {
      vec2 dc = (t - 0.5);
      vec2 conv = uConv * (0.35 + 1.5 * vec2(abs(dc.x), abs(dc.y)));
      vec3 sr = beamChannel(t + vec2(conv.x, conv.y * 0.5));
      vec3 sg = beamChannel(t);
      vec3 sb = beamChannel(t - vec2(conv.x, -conv.y * 0.3));
      vec3 scan = vec3(sr.r, sg.g, sb.b);
      vec3 flat3 = toLin(texture(uImg, t).rgb);
      lin = mix(flat3, scan, uScan);

      vec3 m = maskAt(frag);
      lin *= m * (1.0 + uMaskStr * 0.9);

      vec3 glow = toLin(texture(uGlow, t).rgb);
      lin = mix(lin, glow, uDiffusion * 0.45);
      lin += glow * uHalation * 0.75;

      lin *= uFlicker;
      float vig = 16.0 * t.x * t.y * (1.0 - t.x) * (1.0 - t.y);
      lin *= mix(1.0, pow(clamp(vig, 0.0, 1.0), 0.35), uVignette);
    } else {
      lin = toLin(texture(uImg, t).rgb);
    }
    lin *= uTemp;
    lin *= uPowerGlow;
    col = lin * inside;
  }

  if (uCrtOn > 0.5) {
    vec2 g = (t - 0.5) * asp;
    float refl = smoothstep(0.9, -0.2, length(g - vec2(-0.35 * uFrameAspect, 0.32))) * 0.05;
    refl += smoothstep(0.03, 0.0, abs(sd + 0.012)) * 0.015;
    col += vec3(refl) * uReflection * inside;

    if (inside < 1.0) {
      vec3 bezel = vec3(0.0);
      if (uBezel > 0) {
        vec3 baseC = uBezel == 1 ? vec3(0.018) : vec3(0.21);
        float e = clamp(sd * 7.0, 0.0, 1.0);
        float lip = smoothstep(0.0, 0.025, sd);
        vec2 tm = t;
        if (tm.x < 0.0) tm.x = -tm.x; else if (tm.x > 1.0) tm.x = 2.0 - tm.x;
        if (tm.y < 0.0) tm.y = -tm.y; else if (tm.y > 1.0) tm.y = 2.0 - tm.y;
        vec3 reflect3 = toLin(texture(uGlow, clamp(tm, 0.0, 1.0)).rgb);
        float fall = exp(-sd * 26.0);
        float lightTop = 0.85 + 0.3 * clamp(p.y + 0.5, 0.0, 1.0);
        bezel = baseC * lightTop * mix(0.45, 1.0, lip) + reflect3 * fall * (uBezel == 1 ? 0.16 : 0.24);
        float grain = h3(int(frag.x), int(frag.y), 7) - 0.5;
        bezel += grain * 0.004 * (1.0 - e * 0.5);
      }
      col = mix(bezel, col, inside);
    }
  }

  vec3 outc = pow(max(col, 0.0), vec3(1.0 / 2.2));
  outc += (h3(int(frag.x), int(frag.y), uFrame) - 0.5) / 255.0;
  outColor = vec4(outc, 1.0);
}`;

/* Plain copy, used to read the finished frame back at export size. */
export const COPY = COMMON + `
uniform sampler2D uIn;
void main() { outColor = vec4(texture(uIn, vUv).rgb, 1.0); }`;
