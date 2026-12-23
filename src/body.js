// Fuente del cuerpo para el hilo principal: elige Worker, hilo principal o modo simple.
import { BodyEngine, loadSegmenter } from './body-core.js';

const LONG = 256, MIN_GAP = 30;   // lado largo que recibe el modelo · ms mínimos entre cuadros
const timeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('tiempo agotado')), ms))]);

export class Body {
  constructor(video, onResult) { this.video = video; this.on = onResult; this.kind = 'none'; this.busy = false; this.last = 0; this.stamp = -1; this.gen = 0; this.cost = 0; }
  async load(base) {
    if (this.kind !== 'none') return this.kind;
    if (!this.loading) this.loading = this.start(base);
    return this.loading;
  }
  async start(base) {
    if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
      let w;
      try {
        w = new Worker(new URL('./body.worker.js', import.meta.url));
        await timeout(new Promise((ok, no) => {
          w.onmessage = e => (e.data.type === 'ready' ? ok() : no(new Error(e.data.message))); w.onerror = e => no(new Error(e.message || 'worker'));
          w.postMessage({ type: 'init', base });
        }), 25000);
        w.onmessage = ({ data }) => {
          this.busy = false; if (data.type === 'error') return console.warn(data.message);
          this.cost += (performance.now() - this.last - this.cost) * .1;
          if (data.res && data.gen === this.gen) this.on(data.res);
        };
        w.onerror = null; this.worker = w; return (this.kind = 'worker');
      } catch (e) { console.warn('worker del cuerpo', e); w?.terminate(); }
    }
    try { this.engine = new BodyEngine(await timeout(loadSegmenter(base), 25000)); return (this.kind = 'main'); }
    catch (e) { console.warn('segmentador', e); this.engine = new BodyEngine(null); return (this.kind = 'simple'); }
  }
  send(type) { if (type === 'reset') this.gen++; if (this.worker) this.worker.postMessage({ type }); else this.engine?.command(type); }
  tick(now) {
    const v = this.video;
    if (this.kind === 'none' || this.busy || v.readyState < 2 || !v.videoWidth || now - this.last < MIN_GAP || v.currentTime === this.stamp) return;
    this.stamp = v.currentTime; this.last = now;
    const k = Math.min(1, LONG / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    if (this.worker) {
      this.busy = true; const gen = this.gen;
      createImageBitmap(v, { resizeWidth: w, resizeHeight: h, resizeQuality: 'low' }).then(img => this.worker.postMessage({ type: 'frame', img, now, gen }, [img]), () => { this.busy = false; });
    } else {
      this.cv ||= document.createElement('canvas'); if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
      this.cv.getContext('2d').drawImage(v, 0, 0, w, h);
      try { const r = this.engine.run(this.cv, now); if (r) this.on(r); } catch (e) { console.warn(e); }
    }
  }
}

/* Figura propia: baila en la portada y ocupa el lugar de la persona cuando no hay cámara (campo con el mismo formato) */
export class Figure {
  constructor() { this.t = 0; this.at = null; }
  /** place: {x, y} centro en 0..1 y s = alto relativo */
  make(aspect, dt, a, place) {
    const at = this.at ||= { ...place }, ease = 1 - Math.exp(-dt / .5);
    for (const k in place) at[k] += (place[k] - at[k]) * ease;
    this.t += dt * (.8 + a.level * 1.2);
    const gw = aspect > 1 ? 128 : Math.max(24, Math.round(128 * aspect)), gh = aspect > 1 ? Math.max(24, Math.round(128 / aspect)) : 128, f = new Float32Array(gw * gh), L = 128;
    // unidades: alto de la figura = 1, centro en 0
    const t = this.t, s = Math.sin(t * .9), c = Math.cos(t * .7), up = .5 + .5 * Math.sin(t * .37), b = a.pulse * .012 + a.kick * .01;
    const hip = [s * .03, .08 + b], neck = [s * -.018, -.25 + b], head = [s * -.034, -.365 + b * 1.4], shL = [neck[0] - .085, -.2 + b], shR = [neck[0] + .085, -.2 + b];
    const arm = (sh, d, u, w) => { const e = [sh[0] + d * (.1 + .03 * u), sh[1] + .13 - .2 * u + w * .03]; return [sh, e, [e[0] + d * (.02 + .07 * u) + w * .03, e[1] + .15 - .3 * u]]; };
    const [aL, eL, wL] = arm(shL, -1, up, s), [aR, eR, wR] = arm(shR, 1, .5 + .5 * Math.sin(t * .37 + 1.9), c);
    const caps = [[neck, hip, .075, .07], [neck, head, .032, .032], [aL, eL, .034, .026], [eL, wL, .026, .018], [aR, eR, .034, .026], [eR, wR, .026, .018],
      [[hip[0] - .035, hip[1]], [-.065 + s * .01, .28], .056, .036], [[-.065 + s * .01, .28], [-.07, .5], .036, .024], [[hip[0] + .035, hip[1]], [.065 + s * .01, .28], .056, .036], [[.065 + s * .01, .28], [.075, .5], .036, .024]];
    const scale = Math.min(at.s * gh, 1.15 * gw), k = .035, ox = gw * at.x, oy = gh * at.y;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const px = (x + .5 - ox) / scale, py = (y + .5 - oy) / scale;
      let d = Math.hypot(px - head[0], (py - head[1]) * .86) - .058;
      for (const [p, q, r0, r1] of caps) {
        const bx = q[0] - p[0], by = q[1] - p[1], h = Math.min(1, Math.max(0, ((px - p[0]) * bx + (py - p[1]) * by) / (bx * bx + by * by)));
        const v = Math.hypot(px - p[0] - bx * h, py - p[1] - by * h) - r0 - (r1 - r0) * h, m = Math.max(0, k - Math.abs(d - v)) / k;
        d = Math.min(d, v) - m * m * k * .25;
      }
      f[y * gw + x] = d * scale / L;
    }
    const X = v => at.x + v * scale / gw, Y = v => at.y + v * scale / gh;
    return { gw, gh, field: f, feat: { has: true, cx: X(hip[0] * .5), cy: Y(-.02), x0: X(-.2), x1: X(.2), y0: Y(-.42), y1: Y(.52), motion: .2 } };
  }
}
