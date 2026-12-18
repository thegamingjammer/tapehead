import { VERT, ENCODE, COMPOSITE, TAPE, DAMAGE, TEMPORAL, BLUR, CRT, COPY } from './shaders.js';

class Program {
  constructor(gl, fragSrc, name) {
    this.gl = gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT, name);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragSrc, name);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(prog)}`);
    this.prog = prog;
    this.uniforms = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      this.uniforms[info.name] = { loc: gl.getUniformLocation(prog, info.name), type: info.type };
    }
  }

  use(values, textures) {
    const gl = this.gl;
    gl.useProgram(this.prog);
    let unit = 0;
    for (const [name, tex] of Object.entries(textures || {})) {
      const u = this.uniforms[name];
      if (!u) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u.loc, unit);
      unit++;
    }
    for (const [name, v] of Object.entries(values || {})) {
      const u = this.uniforms[name];
      if (!u) continue;
      switch (u.type) {
        case gl.FLOAT: gl.uniform1f(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2f(u.loc, v[0], v[1]); break;
        case gl.FLOAT_VEC3: gl.uniform3f(u.loc, v[0], v[1], v[2]); break;
        case gl.INT:
        case gl.BOOL: gl.uniform1i(u.loc, v | 0); break;
        default: break;
      }
    }
  }
}

function compile(gl, type, src, name) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`${name}: ${gl.getShaderInfoLog(sh)}`);
  return sh;
}

class Target {
  constructor(gl, w, h, { float = true, filter } = {}) {
    this.gl = gl;
    this.w = w;
    this.h = h;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const f = filter || gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose() {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.fbo);
  }
}

function makeTexture(gl, { mip = false, nearest = false } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  return t;
}

export class Pipeline {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL 2 is not available on this graphics driver.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This GPU cannot render to float textures.');
    this.gl = gl;
    this.canvas = canvas;
    this.progs = {
      encode: new Program(gl, ENCODE, 'encode'),
      composite: new Program(gl, COMPOSITE, 'composite'),
      tape: new Program(gl, TAPE, 'tape'),
      damage: new Program(gl, DAMAGE, 'damage'),
      temporal: new Program(gl, TEMPORAL, 'temporal'),
      blur: new Program(gl, BLUR, 'blur'),
      crt: new Program(gl, CRT, 'crt'),
      copy: new Program(gl, COPY, 'copy'),
    };
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    this.srcTex = makeTexture(gl, { mip: true });
    this.osdTex = makeTexture(gl, { nearest: true });
    this.srcSize = [1, 1];
    this.hasSrc = false;
    this.sig = null;
    this.out = null;
    this.histIndex = 0;
    this.needsReset = true;
  }

  ensureSignal(w, h) {
    if (this.sig && this.sig.w === w && this.sig.h === h) return;
    if (this.sig) for (const t of Object.values(this.sig.t)) t.dispose();
    const gl = this.gl;
    const gw = Math.max(8, Math.round(w / 3));
    const gh = Math.max(8, Math.round(h / 3));
    this.sig = {
      w,
      h,
      t: {
        enc: new Target(gl, w, h),
        comp: new Target(gl, w, h),
        tapeA: new Target(gl, w, h),
        tapeB: new Target(gl, w, h),
        dmg: new Target(gl, w, h),
        hist0: new Target(gl, w, h),
        hist1: new Target(gl, w, h),
        glowA: new Target(gl, gw, gh),
        glowB: new Target(gl, gw, gh),
      },
    };
    this.needsReset = true;
  }

  ensureOutput(w, h) {
    if (this.out && this.out.w === w && this.out.h === h) return;
    if (this.out) this.out.dispose();
    this.out = new Target(this.gl, w, h, { float: false });
  }

  setSourceElement(el, w, h) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, el);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.srcSize = [w, h];
    this.hasSrc = true;
  }

  setSourcePixels(data, w, h) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.srcSize = [w, h];
    this.hasSrc = true;
  }

  clearSource() {
    this.hasSrc = false;
  }

  setOsd(canvas) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.osdTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }

  resetHistory() {
    this.needsReset = true;
  }

  pass(prog, target, values, textures) {
    const gl = this.gl;
    this.progs[prog].use(values, textures);
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // u: uniform sets produced by fx.js. toTexture: render the tube into an offscreen RGBA8 target.
  render(u, outW, outH, toTexture = false) {
    const gl = this.gl;
    const { w, h } = u.signal;
    this.ensureSignal(w, h);
    const T = this.sig.t;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);

    this.pass('encode', T.enc, { ...u.encode, uSrcSize: this.srcSize, uHasSrc: this.hasSrc ? 1 : 0 }, { uSrc: this.srcTex });

    let cur = T.enc;
    if (u.composite.uAmount > 0.001) {
      this.pass('composite', T.comp, u.composite, { uIn: cur.tex });
      cur = T.comp;
    }

    const gens = Math.max(1, u.tapeGens.length);
    let ping = T.tapeA;
    let pong = T.tapeB;
    for (let g = 0; g < gens; g++) {
      this.pass('tape', ping, u.tapeGens[g], { uIn: cur.tex });
      cur = ping;
      [ping, pong] = [pong, ping];
    }

    this.pass('damage', T.dmg, u.damage, { uIn: cur.tex, uOsd: this.osdTex });

    const prev = this.histIndex === 0 ? T.hist0 : T.hist1;
    const next = this.histIndex === 0 ? T.hist1 : T.hist0;
    this.pass('temporal', next, { ...u.temporal, uReset: this.needsReset ? 1 : 0 }, { uCur: T.dmg.tex, uPrev: prev.tex });
    this.needsReset = false;
    if (u.advance) this.histIndex = 1 - this.histIndex;
    const img = next;

    const glowStep = u.glowRadius;
    this.pass('blur', T.glowA, { uStep: [glowStep / T.glowA.w, 0] }, { uIn: img.tex });
    this.pass('blur', T.glowB, { uStep: [0, glowStep / T.glowB.h] }, { uIn: T.glowA.tex });
    this.pass('blur', T.glowA, { uStep: [(glowStep * 2) / T.glowA.w, 0] }, { uIn: T.glowB.tex });
    this.pass('blur', T.glowB, { uStep: [0, (glowStep * 2) / T.glowB.h] }, { uIn: T.glowA.tex });

    const crtVals = { ...u.crt, uSigSize: [w, h], uOutSize: [outW, outH], uRawSize: this.srcSize, uRawOk: this.hasSrc ? 1 : 0 };
    const crtTex = { uImg: img.tex, uGlow: T.glowB.tex, uRaw: this.srcTex };
    if (toTexture) {
      this.ensureOutput(outW, outH);
      this.pass('crt', this.out, crtVals, crtTex);
    } else {
      this.pass('crt', null, crtVals, crtTex);
    }
  }

  readOutput(buffer) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.out.fbo);
    const px = buffer || new Uint8Array(this.out.w * this.out.h * 4);
    gl.readPixels(0, 0, this.out.w, this.out.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }

  dispose() {
    const ext = this.gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
  }
}
