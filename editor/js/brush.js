// Pincelada por baldosas: solo copia lo que toca (deshacer barato) y permite opacidad real sin acumular.
import { canvas, cx } from './util.js';

const T = 512;
// El destino puede venir con otro modo de composición de un paso anterior.
const clean = (g) => { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; };
let tipKey = '', tipC = null;
function tip(hard, color) {
  const key = hard + color; if (key === tipKey) return tipC;
  const c = canvas(256, 256), g = cx(c), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128), n = parseInt(color.slice(1), 16), rgb = `${n >> 16},${(n >> 8) & 255},${n & 255}`;
  for (let i = 0; i <= 16; i++) { const t = i / 16, e = t <= hard ? 1 : .5 + .5 * Math.cos(Math.PI * (t - hard) / (1 - hard + 1e-6)); gr.addColorStop(t, `rgba(${rgb},${e})`); }
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256); tipKey = key; return tipC = c;
}

export class Stroke {
  /** op: 'paint' | 'erase' | 'clone' | 'replace'. replace funde el destino con `from` según la pincelada. En clone, `from` es una copia fija y dx,dy el desplazamiento. */
  constructor({ target, op = 'paint', color = '#ffffff', size, hard = 1, alpha = 1, from = null, dx = 0, dy = 0 }) {
    Object.assign(this, { target, op, color, size, hard, alpha, from, dx, dy, tiles: new Map(), pts: [], carry: 0 });
  }
  each(x0, y0, x1, y1, f) {
    const W = this.target.width, H = this.target.height, p = this.size / 2 + 2;
    const a = Math.max(0, Math.floor((x0 - p) / T)), b = Math.min(Math.ceil(W / T) - 1, Math.floor((x1 + p) / T));
    const c = Math.max(0, Math.floor((y0 - p) / T)), d = Math.min(Math.ceil(H / T) - 1, Math.floor((y1 + p) / T));
    const l = Math.floor(x0 - p), u = Math.floor(y0 - p), r = Math.ceil(x1 + p), v = Math.ceil(y1 + p);
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) {
      const k = j * 4096 + i; let t = this.tiles.get(k);
      if (!t) {
        const x = i * T, y = j * T, w = Math.min(T, W - x), h = Math.min(T, H - y);
        t = { x, y, w, h, before: canvas(w, h), buf: canvas(w, h), dirty: false };
        cx(t.before).drawImage(this.target, -x, -y); this.tiles.set(k, t);
      }
      const q = [Math.max(l, t.x), Math.max(u, t.y), Math.min(r, t.x + t.w), Math.min(v, t.y + t.h)]; if (q[2] <= q[0] || q[3] <= q[1]) continue;
      const o = t.box; t.box = t.dirty ? [Math.min(o[0], q[0]), Math.min(o[1], q[1]), Math.max(o[2], q[2]), Math.max(o[3], q[3])] : q;
      t.dirty = true; const g = cx(t.buf); g.save(); g.translate(-t.x, -t.y); f(g); g.restore();
    }
  }
  stamp(x, y, times = 1) {
    const t = tip(this.hard, this.color), s = this.size;
    this.each(x, y, x, y, (g) => { g.globalAlpha = .35; for (let i = 0; i < times; i++) g.drawImage(t, x - s / 2, y - s / 2, s, s); });
  }
  curve(a, c, b) {
    if (this.hard >= .98) {
      this.each(Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), (g) => {
        g.lineCap = g.lineJoin = 'round'; g.lineWidth = this.size; g.strokeStyle = this.color;
        g.beginPath(); g.moveTo(...a); g.quadraticCurveTo(...c, ...b); g.stroke();
      });
      return;
    }
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]) + Math.hypot(b[0] - c[0], b[1] - c[1]), step = Math.max(.7, this.size * .08);
    if (!len) return;
    let d = step - this.carry;
    for (; d <= len; d += step) { const t = d / len, u = 1 - t; this.stamp(u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]); }
    this.carry = len - (d - step);
  }
  add(x, y) {
    const p = this.pts; p.push([x, y]);
    if (p.length === 1) { if (this.hard >= .98) this.each(x, y, x, y, (g) => { g.fillStyle = this.color; g.beginPath(); g.arc(x, y, this.size / 2, 0, 7); g.fill(); }); else this.stamp(x, y, 6); return; }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = p.length;
    if (n === 2) this.curve(p[0], p[0], mid(p[0], p[1])); else this.curve(mid(p[n - 3], p[n - 2]), p[n - 2], mid(p[n - 2], p[n - 1]));
    if (n > 3) p.shift();
  }
  /** Compone lo pendiente sobre el destino. Devuelve el rectángulo cambiado. */
  flush() {
    let r = null; const g = cx(this.target);
    for (const t of this.tiles.values()) if (t.dirty) {
      // Solo se recompone el recuadro que ha cambiado desde la última vez, no la baldosa entera.
      t.dirty = false; const [X, Y, X1, Y1] = t.box, w = X1 - X, h = Y1 - Y, bx = X - t.x, by = Y - t.y; let ink = t.buf, ix = bx, iy = by;
      if (this.from) {
        ink = canvas(w, h); ix = iy = 0; const k = cx(ink); k.drawImage(t.buf, -bx, -by); k.globalCompositeOperation = 'source-in';
        k.drawImage(this.from, -X - this.dx, -Y - this.dy);
      }
      g.save(); clean(g); g.clearRect(X, Y, w, h); g.drawImage(t.before, bx, by, w, h, X, Y, w, h);
      g.globalAlpha = this.alpha; g.globalCompositeOperation = this.op === 'erase' || this.op === 'replace' ? 'destination-out' : 'source-over';
      if (this.op === 'replace') { g.drawImage(t.buf, bx, by, w, h, X, Y, w, h); g.globalCompositeOperation = 'lighter'; }
      g.drawImage(ink, ix, iy, w, h, X, Y, w, h); g.restore();
      const x0 = Math.min(r ? r.x : Infinity, X), y0 = Math.min(r ? r.y : Infinity, Y);
      r = { x: x0, y: y0, w: Math.max(r ? r.x + r.w : 0, X1) - x0, h: Math.max(r ? r.y + r.h : 0, Y1) - y0 };
    }
    return r;
  }
  finish() { const p = this.pts, n = p.length; if (n > 1) { const a = p[n - 2], b = p[n - 1]; this.curve([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, b); } return this.flush(); }
  patches() { return [...this.tiles.values()].map((t) => ({ target: this.target, x: t.x, y: t.y, c: t.before })); }
  cancel() { const g = cx(this.target); clean(g); for (const t of this.tiles.values()) { g.clearRect(t.x, t.y, t.w, t.h); g.drawImage(t.before, t.x, t.y); } }
}
