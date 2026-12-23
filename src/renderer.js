import { VERT, SCENES, sceneFrag, FIELD, COPY, TRAIL, BLUR, FINAL } from './shaders.js';
import { HIST_LEN, BANDS } from './audio.js';

const FIELD_LONG = 288, PAST = 16;
const UNITS = { uField: 0, uAud: 1, uRaw: 2, uPrev: 3, uSrc: 4, uLines: 5, uTrail: 6, uBloom: 7, uVid: 8, uPast: 9 };

export class Renderer {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('sin WebGL2');
    this.canvas = canvas;
    const full = gl.getExtension('EXT_color_buffer_float');
    if (!full && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('sin texturas flotantes');
    this.HDR = full ? [gl.R11F_G11F_B10F, gl.RGB, gl.HALF_FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
    this.F16 = [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
    gl.bindVertexArray(gl.createVertexArray()); gl.disable(gl.DITHER);
    // se lanzan todas las compilaciones juntas y se consultan después: el navegador las paraleliza
    const vs = this.shader(gl.VERTEX_SHADER, VERT);
    this.scenes = SCENES.map(s => this.program(vs, sceneFrag(s)));
    [this.pField, this.pCopy, this.pTrail, this.pBlur, this.pFinal] = [FIELD, COPY, TRAIL, BLUR, FINAL].map(f => this.program(vs, f));
    this.aud = this.tex(gl.LINEAR, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, HIST_LEN, BANDS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.raw = this.tex(); this.rawKey = ''; this.vid = this.tex(); this.eco = { layer: 0, frac: 0 };
    this.w = this.h = 0; this.fw = 0;
  }
  shader(type, src) { const gl = this.gl, s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
  program(vs, src) {
    const gl = this.gl, fs = this.shader(gl.FRAGMENT_SHADER, src), id = gl.createProgram();
    gl.attachShader(id, vs); gl.attachShader(id, fs); gl.linkProgram(id); return { id, fs, u: null };
  }
  use(p) {
    const gl = this.gl; gl.useProgram(p.id);
    if (!p.u) {
      if (!gl.getProgramParameter(p.id, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(p.fs) || gl.getProgramInfoLog(p.id) || 'shader');
      p.u = {}; const n = gl.getProgramParameter(p.id, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(p.id, i); p.u[name] = gl.getUniformLocation(p.id, name); if (name in UNITS) gl.uniform1i(p.u[name], UNITS[name]); }
    }
    return p.u;
  }
  set(u, vals) {
    const gl = this.gl;
    for (const k in vals) { const l = u[k], v = vals[k]; if (!l) continue;
      if (typeof v === 'number') gl.uniform1f(l, v); else if (v.length === 2) gl.uniform2fv(l, v); else if (v.length === 3) gl.uniform3fv(l, v); else gl.uniform4fv(l, v); }
  }
  tex(filter = this.gl.LINEAR, wrap = this.gl.CLAMP_TO_EDGE) {
    const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap); return t;
  }
  target(w, h, fmt) {
    const gl = this.gl, t = this.tex(); gl.texStorage2D(gl.TEXTURE_2D, 1, fmt[0], w, h);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return { t, f, w, h };
  }
  free(...a) { for (const r of a) if (r) { this.gl.deleteTexture(r.t); this.gl.deleteFramebuffer(r.f); } }
  bind(name, t) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + UNITS[name]); gl.bindTexture(gl.TEXTURE_2D, t); }
  draw(to) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null); gl.viewport(0, 0, to ? to.w : this.w, to ? to.h : this.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }

  resize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = this.canvas.width = w; this.h = this.canvas.height = h;
    const h2 = [Math.ceil(w / 2), Math.ceil(h / 2)], h4 = [Math.ceil(w / 4), Math.ceil(h / 4)], old = this.trail;
    this.free(this.lines, this.trail2, this.bA, this.bB);
    this.lines = this.target(w, h, [this.gl.RGBA8]); this.trail = this.target(...h2, this.HDR); this.trail2 = this.target(...h2, this.HDR);
    this.bA = this.target(...h4, this.HDR); this.bB = this.target(...h4, this.HDR);
    if (old) { this.copy(old, this.trail); this.free(old); }       // la estela sobrevive al cambio de resolución
  }
  copy(from, to) { this.set(this.use(this.pCopy), { uRes: [to.w, to.h] }); this.bind('uSrc', from.t); this.draw(to); }

  /** Campo nuevo del cuerpo (no hace falta que llegue en cada cuadro) */
  body(field, w, h) {
    const gl = this.gl; this.bind('uRaw', this.raw); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (this.rawKey !== w + 'x' + h) {
      this.rawKey = w + 'x' + h; gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, field);
      this.rw = w; this.rh = h;
      const k = FIELD_LONG / Math.max(w, h), fw = Math.round(w * k), fh = Math.round(h * k);
      if (fw !== this.fw || fh !== this.fh) {
        this.free(this.fA, this.fB); this.fA = this.target(fw, fh, this.F16); this.fB = this.target(fw, fh, this.F16); this.fw = fw; this.fh = fh; this.fresh = true;
        if (this.past) gl.deleteTexture(this.past);
        this.past = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + UNITS.uPast); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.past);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, fw, fh, PAST);
        for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, p, gl.LINEAR);
        for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, p, gl.CLAMP_TO_EDGE);
        this.pastF ||= gl.createFramebuffer();
      }
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.FLOAT, field);
  }
  capture(layer) {
    const gl = this.gl; this.set(this.use(this.pCopy), { uRes: [this.fw, this.fh] }); this.bind('uSrc', this.fA.t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pastF); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.past, 0, layer);
    gl.viewport(0, 0, this.fw, this.fh); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  /** f: {dt, uniforms, scene, next, front, glow, hist, eco:{capture, layer, frac, step}, video, mix, dim} */
  frame(f) {
    const gl = this.gl, dt = f.dt; if (!this.fA) return;
    gl.disable(gl.BLEND);
    if (f.hist.dirty) { this.bind('uAud', this.aud); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HIST_LEN, BANDS, gl.RGBA, gl.UNSIGNED_BYTE, f.hist.data); f.hist.dirty = false; }
    // campo
    this.set(this.use(this.pField), { uRes: [this.fw, this.fh], uSize: [this.rw, this.rh], uK: this.fresh ? 1 : 1 - Math.exp(-dt / .05), uDt: this.fresh ? 9 : dt });
    this.bind('uRaw', this.raw); this.bind('uPrev', this.fA.t); this.draw(this.fB); [this.fA, this.fB] = [this.fB, this.fA];
    if (this.fresh) for (let i = 0; i < PAST; i++) this.capture(i); else if (f.eco.capture) this.capture(f.eco.layer);
    this.fresh = false; this.bind('uField', this.fA.t); this.bind('uAud', this.aud);
    // líneas
    const px = 1 / Math.min(this.w, this.h), U = { ...f.uniforms, uPx: px, uRes: [this.w, this.h], uEco: [f.eco.layer, f.eco.frac, f.eco.step] };
    const pass = (i, front) => { this.set(this.use(this.scenes[i]), { ...U, uFront: front }); this.draw(this.lines); };
    if (f.next < 0) pass(f.scene, [0, 0, 0]);
    else { pass(f.scene, [f.front, -1, 0]); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); pass(f.next, [f.front, 1, f.glow]); gl.disable(gl.BLEND); }
    // estela y halo
    const keep = Math.exp(-dt / f.tail);
    this.set(this.use(this.pTrail), { ...U, uRes: [this.trail.w, this.trail.h], uTr: [dt, keep, (1 - keep) * 1.7] });
    this.bind('uPrev', this.trail.t); this.bind('uSrc', this.lines.t); this.draw(this.trail2); [this.trail, this.trail2] = [this.trail2, this.trail];
    const { bA, bB } = this; this.copy(this.trail, bA);
    const u = this.use(this.pBlur);
    for (const s of [1, 2.2]) { this.set(u, { uRes: [bA.w, bA.h], uDir: [s / bA.w, 0] }); this.bind('uSrc', bA.t); this.draw(bB); this.set(u, { uDir: [0, s / bA.h] }); this.bind('uSrc', bB.t); this.draw(bA); }
    // imagen final
    if (f.video) { this.bind('uVid', this.vid); try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, f.video); } catch { f.mix[2] = 0; } }
    this.set(this.use(this.pFinal), { ...f.uniforms, uRes: [this.w, this.h], uMix: [...f.mix, f.dim], uSeed: Math.random() * 50 });
    this.bind('uLines', this.lines.t); this.bind('uTrail', this.trail.t); this.bind('uBloom', bA.t); this.draw(null);
  }
}

/* Resolución adaptativa: baja si no se sostiene la fluidez, y se rinde si bajar no ayuda */
export class Quality {
  constructor() { this.scale = 1; this.avg = 0; this.t = 0; this.before = 0; this.locked = false; this.good = 0; }
  push(ms) {
    if (ms > 250) return false;
    this.avg = this.avg ? this.avg + (ms - this.avg) * .04 : ms; this.t += ms;
    if (this.t < 1500) return false;
    if (this.before) { if (this.avg > this.before * .94) { this.scale = this.prev; this.locked = true; } this.before = 0; this.t = 0; return this.locked; }
    if (!this.locked && this.avg > 19.5 && this.scale > .5) { this.before = this.avg; this.prev = this.scale; this.scale = Math.max(.5, this.scale * .8); this.t = 0; return true; }
    return false;
  }
}
