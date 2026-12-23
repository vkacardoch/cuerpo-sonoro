// Cuerpo: máscara -> campo de distancia con signo + rasgos + color de la ropa.
// Corre igual dentro del Worker o en el hilo principal.

const GRID = 160, INF = 1e12;
const smooth = (a, b, v) => { v = Math.min(1, Math.max(0, (v - a) / (b - a))); return v * v * (3 - 2 * v); };

/* Transformada euclidiana exacta (Felzenszwalb y Huttenlocher) */
function edt1d(g, off, stride, n, f, v, z) {
  v[0] = 0; z[0] = -INF; z[1] = INF; f[0] = g[off];
  for (let q = 1, k = 0; q < n; q++) {
    f[q] = g[off + q * stride];
    let s;
    do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < n; q++) { while (z[k + 1] < q) k++; const r = v[k]; g[off + q * stride] = f[r] + (q - r) * (q - r); }
}

export class BodyCore {
  constructor() { this.key = ''; this.invert = null; this.votes = 0; this.lost = 99; this.last = 0; }
  resetOrientation() { this.invert = null; this.votes = 0; }
  setup(w, h) {
    const k = GRID / Math.max(w, h), gw = this.gw = Math.max(8, Math.round(w * k)), gh = this.gh = Math.max(8, Math.round(h * k)), n = gw * gh, m = Math.max(gw, gh) + 2;
    this.key = w + 'x' + h; this.m = new Float32Array(n); this.prev = new Float32Array(n); this.lab = new Int32Array(n); this.stack = new Int32Array(n);
    this.out = new Float64Array(n); this.inn = new Float64Array(n); this.tmp = new Float32Array(n);
    this.f = new Float64Array(m); this.v = new Int32Array(m); this.z = new Float64Array(m);
  }
  // algunos modelos entregan la confianza del fondo: se vota comparando bordes contra centro
  orient(raw, w, h) {
    let b = 0, nb = 0, c = 0, nc = 0;
    for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
      const v = raw[y * w + x];
      if (x < w * .08 || x > w * .92 || y < h * .06) { b += v; nb++; } else if (Math.abs(x - w / 2) < w * .18 && y > h * .3) { c += v; nc++; }
    }
    const d = c / nc - b / nb;
    if (Math.abs(d) > .35) { this.votes += Math.sign(d); if (Math.abs(this.votes) >= 6) this.invert = this.votes < 0; }
  }
  process(raw, w, h, now, isModel) {
    if (this.key !== w + 'x' + h) this.setup(w, h);
    if (isModel && this.invert === null) this.orient(raw, w, h);
    const { gw, gh, m, prev, lab, stack, tmp } = this, n = gw * gh, inv = this.invert === true;
    const dt = Math.min(.25, Math.max(.01, (now - this.last) / 1000)); this.last = now;
    // reducción bilineal + suavizado temporal (más firme si casi no hay cambio: sin temblor)
    prev.set(m); let motion = 0;
    for (let y = 0; y < gh; y++) {
      const fy = Math.max(0, Math.min(h - 1.001, (y + .5) * h / gh - .5)), y0 = fy | 0, ty = fy - y0;
      for (let x = 0; x < gw; x++) {
        const fx = Math.max(0, Math.min(w - 1.001, (x + .5) * w / gw - .5)), x0 = fx | 0, tx = fx - x0, j = y0 * w + x0, jr = x0 + 1 < w ? 1 : 0, jd = y0 + 1 < h ? w : 0;
        let s = (raw[j] * (1 - tx) + raw[j + jr] * tx) * (1 - ty) + (raw[j + jd] * (1 - tx) + raw[j + jd + jr] * tx) * ty;
        if (inv) s = 1 - s;
        const i = y * gw + x, d = Math.abs(s - m[i]); m[i] += (s - m[i]) * (.3 + .6 * smooth(.08, .5, d)); motion += Math.abs(m[i] - prev[i]);
      }
    }
    // islas: se conservan solo las manchas con tamaño de persona
    lab.fill(0); const size = [0]; let big = 0;
    for (let s = 0; s < n; s++) if (m[s] > .5 && !lab[s]) {
      const id = size.length; let sp = 0, c = 0; stack[sp++] = s; lab[s] = id;
      while (sp) { const i = stack[--sp], x = i % gw; c++;
        if (x > 0 && m[i - 1] > .5 && !lab[i - 1]) { lab[i - 1] = id; stack[sp++] = i - 1; }
        if (x < gw - 1 && m[i + 1] > .5 && !lab[i + 1]) { lab[i + 1] = id; stack[sp++] = i + 1; }
        if (i >= gw && m[i - gw] > .5 && !lab[i - gw]) { lab[i - gw] = id; stack[sp++] = i - gw; }
        if (i < n - gw && m[i + gw] > .5 && !lab[i + gw]) { lab[i + gw] = id; stack[sp++] = i + gw; } }
      size.push(c); if (c > big) big = c;
    }
    const keep = size.map(c => c > Math.max(big * .12, n * .004));
    let area = 0, sx = 0, sy = 0, x0 = gw, x1 = 0, y0 = gh, y1 = 0;
    const { out, inn } = this;
    for (let i = 0; i < n; i++) {
      let a = m[i]; const x = i % gw, y = (i / gw) | 0;
      if (a > .5 && !keep[lab[i]]) a = 0;
      if (a > .5) { area++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      tmp[i] = a - .5;
    }
    // semillas: solo celdas pegadas al borde, con distancia menor a un píxel según la pendiente.
    // así una zona dudosa (máscara cercana a 0.5) no aplana el campo
    for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) {
      const a = tmp[i], q = a > 0, l = tmp[x ? i - 1 : i], r = tmp[x < gw - 1 ? i + 1 : i], u = tmp[y ? i - gw : i], d = tmp[y < gh - 1 ? i + gw : i];
      let e = INF;
      if ((l > 0) !== q || (r > 0) !== q || (u > 0) !== q || (d > 0) !== q) e = Math.min(1, Math.abs(a) / Math.max(.25, Math.hypot(r - l, d - u) / 2)) ** 2;
      out[i] = q ? 0 : e; inn[i] = q ? e : 0;
    }
    const seen = area / n > .015; this.lost = seen ? 0 : this.lost + dt;
    const L = Math.max(gw, gh), has = seen;
    let feat;
    if (seen) {
      feat = { has, cx: (sx / area + .5) / gw, cy: (sy / area + .5) / gh, x0: x0 / gw, x1: (x1 + 1) / gw, y0: y0 / gh, y1: (y1 + 1) / gh, motion: Math.min(1, motion / Math.sqrt(area) / 6 / (dt * 30)) };
      this.feat = feat;
    } else feat = { ...(this.feat || { cx: .5, cy: .5, x0: .4, x1: .6, y0: .3, y1: .7 }), has: false, motion: 0 };
    if (!seen && this.lost < .5) return { gw, gh, field: null, feat };   // parpadeo breve: se mantiene lo último
    const field = new Float32Array(n);
    if (!seen) {                                                          // nadie: un círculo que espera
      feat = { has: false, cx: .5, cy: .5, x0: .5 - .12 * L / gw, x1: .5 + .12 * L / gw, y0: .5 - .12 * L / gh, y1: .5 + .12 * L / gh, motion: 0 };
      for (let i = 0; i < n; i++) field[i] = Math.hypot(i % gw + .5 - gw / 2, ((i / gw) | 0) + .5 - gh / 2) / L - .12;
      return { gw, gh, field, feat };
    }
    for (const g of [out, inn]) {
      for (let x = 0; x < gw; x++) edt1d(g, x, gw, gh, this.f, this.v, this.z);
      for (let y = 0; y < gh; y++) edt1d(g, y * gw, 1, gw, this.f, this.v, this.z);
    }
    for (let i = 0; i < n; i++) field[i] = (Math.sqrt(Math.min(out[i], 4 * L * L)) - Math.sqrt(Math.min(inn[i], 4 * L * L))) / L;
    // suavizado binomial: quita escalones y ablanda las aristas del campo
    for (let k = 0; k < 2; k++) {
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = y * gw + x; tmp[i] = (field[x ? i - 1 : i] + 2 * field[i] + field[x < gw - 1 ? i + 1 : i]) * .25; }
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = y * gw + x; field[i] = (tmp[y ? i - gw : i] + 2 * tmp[i] + tmp[y < gh - 1 ? i + gw : i]) * .25; }
    }
    return { gw, gh, field, feat };
  }
  /** Tono dominante de la ropa: histograma circular pesado por croma. null = colores neutros */
  hue(rgba, w, h) {
    const { m, gw, gh } = this, H = new Float32Array(36); let tot = 0, cnt = 0;
    if (!m) return null;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (m[Math.min(gh - 1, (y * gh / h) | 0) * gw + Math.min(gw - 1, (x * gw / w) | 0)] < .8) continue;
      const j = (y * w + x) * 4, [, C, hh] = rgb2oklch(rgba[j], rgba[j + 1], rgba[j + 2]); cnt++;
      const deg = hh * 180 / Math.PI, skin = deg > 25 && deg < 80 && C < .13 ? .12 : 1;   // la piel pesa poco
      const k = Math.max(0, C - .035) * skin; H[((deg + 360) % 360 / 10) | 0] += k; tot += k;
    }
    if (cnt < 20 || tot / cnt < .008) return null;
    let b = 0, bv = -1;
    for (let i = 0; i < 36; i++) { const v = H[(i + 35) % 36] * .6 + H[i] + H[(i + 1) % 36] * .6; if (v > bv) { bv = v; b = i; } }
    const l = H[(b + 35) % 36], r = H[(b + 1) % 36];
    return (b * 10 + 5 + 10 * (r - l) / (l + r + H[b] + 1e-9) + 360) % 360;
  }
}

function rgb2oklch(r, g, b) {
  const f = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  r = f(r); g = f(g); b = f(b);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}
/** OKLCH -> sRGB 0..1, bajando el croma hasta que el color exista en pantalla */
export function oklch(L, C, deg) {
  const h = deg * Math.PI / 180;
  for (let c = C; ; c -= .01) {
    const a = Math.cos(h) * Math.max(0, c), b = Math.sin(h) * Math.max(0, c);
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    const o = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
    if (c <= 0 || o.every(v => v > -.002 && v < 1.002)) return o.map(v => { v = Math.min(1, Math.max(0, v)); return v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055; });
  }
}

/** Carga MediaPipe. `base` es la carpeta raíz de la app. */
export async function loadSegmenter(base) {
  const u = p => new URL(p, base).href;
  const { ImageSegmenter } = await import(u('lib/vision_bundle.mjs'));
  const bin = atob((await import(u('models/selfie_segmenter.js'))).default), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const files = { wasmLoaderPath: u('wasm/vision_wasm_internal.js'), wasmBinaryPath: u('wasm/vision_wasm_internal.wasm') };
  const make = delegate => ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetBuffer: buf.slice(), delegate }, runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true });
  try { return await make('GPU'); } catch (e) { console.warn('segmentador en GPU', e); return make('CPU'); }
}

/** Un cuadro de video entra, un campo sale. */
export class BodyEngine {
  constructor(seg) { this.seg = seg; this.core = new BodyCore(); this.ts = 0; this.hueAt = 0; this.bg = null; this.grab = false; }
  pixels(img, w, h) {
    if (!this.cv || this.cv.width !== w || this.cv.height !== h) {
      this.cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
      this.cx = this.cv.getContext('2d', { willReadFrequently: true });
    }
    this.cx.drawImage(img, 0, 0, w, h); return this.cx.getImageData(0, 0, w, h).data;
  }
  run(img, now) {
    let res = null; const W = img.width, H = img.height;
    if (this.seg) {
      this.ts = Math.max(this.ts + 1, Math.round(now));
      this.seg.segmentForVideo(img, this.ts, r => { const m = r.confidenceMasks?.[0]; if (m) res = this.core.process(m.getAsFloat32Array(), m.width, m.height, now, true); });
    } else {                                                             // sin modelo: diferencia contra el fondo capturado
      const w = W >> 1, h = H >> 1, d = this.pixels(img, w, h), raw = new Float32Array(w * h);
      if (this.grab) { this.bg = d.slice(); this.grab = false; }
      if (this.bg?.length === d.length) for (let i = 0; i < raw.length; i++) { const j = i * 4; raw[i] = smooth(.07, .18, (Math.abs(d[j] - this.bg[j]) + Math.abs(d[j + 1] - this.bg[j + 1]) + Math.abs(d[j + 2] - this.bg[j + 2])) / 765); }
      res = this.core.process(raw, w, h, now, false);
    }
    if (res?.feat.has && now - this.hueAt > 900) {
      this.hueAt = now; const k = 72 / Math.max(W, H), w = Math.round(W * k), h = Math.round(H * k);
      res.hue = this.core.hue(this.pixels(img, w, h), w, h);
    }
    return res;
  }
  command(c) { if (c === 'reset') { this.core.resetOrientation(); this.bg = null; } else if (c === 'background') this.grab = true; }
}
