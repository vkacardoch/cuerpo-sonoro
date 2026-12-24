// Documento, capas, historial y composición.
import { canvas, cx, copy, uid, MAX_AREA, MAX_SIDE, MOBILE, fitScale } from './util.js';
import { mul, apply, trs, boundsOf } from './geom.js';
import { alphaBounds } from './pixels.js';
import { ver, bump } from './versions.js';
import { adjust } from './gl.js';
import { rasterVector } from './vector.js';

export const S = { w: 0, h: 0, bg: null, layers: [], active: null, sel: null, name: 'montaje' };
const subs = new Set();
export const onChange = (f) => subs.add(f);
export const changed = (what = 'all') => subs.forEach((f) => f(what));

export const layer = (id) => S.layers.find((l) => l.id === id);
export const active = () => layer(S.active) || null;
export const index = (l) => S.layers.indexOf(l);

export function makeLayer(o) {
  return { id: uid(), name: 'Capa', kind: 'image', src: null, mask: null, x: S.w / 2, y: S.h / 2, sx: 1, sy: 1, rot: 0, opacity: 1, blend: 'source-over', visible: true, locked: false, clip: false, adj: null, shadow: null, glow: null, line: null, data: null, ...o };
}
export function insert(l, at = active() ? index(active()) + 1 : S.layers.length) { S.layers.splice(at, 0, l); S.active = l.id; S.sel = null; return l; }

// ── Historial ────────────────────────────────────────────────────────────────
const snapLayer = (l) => ({ ...l, adj: l.adj && { ...l.adj }, shadow: l.shadow && { ...l.shadow }, glow: l.glow && { ...l.glow }, line: l.line && { ...l.line }, data: l.data && { ...l.data } });
const snap = () => ({ w: S.w, h: S.h, bg: S.bg, active: S.active, sel: S.sel, layers: S.layers.map(snapLayer) });
let last = null, past = [], future = [], hold = 0;
const BUDGET = MOBILE ? 3.2e8 : 1.4e9;

function restore(s) { Object.assign(S, { w: s.w, h: s.h, bg: s.bg, active: s.active, sel: s.sel, layers: s.layers.map(snapLayer) }); last = snap(); }
function weigh() {
  const live = new Set(), seen = new Set(); let n = 0;
  const each = (s, f) => { for (const l of s.layers) { f(l.src); if (l.mask) f(l.mask); } if (s.sel) f(s.sel.c); };
  each(S, (c) => live.add(c));
  for (const e of [...past, ...future]) {
    for (const s of [e.before, e.after]) each(s, (c) => { if (!live.has(c) && !seen.has(c)) { seen.add(c); n += c.width * c.height * 4; } });
    for (const p of e.patches) n += p.c.width * p.c.height * 4;
  }
  return n;
}
export function commit(label, patches = []) {
  const now = snap();
  past.push({ label, before: last, after: now, patches }); last = now; future = [];
  while (past.length > 80 || (past.length > 1 && weigh() > BUDGET)) past.shift();
  S.dirty = true; changed('commit');
}
/** Descarta lo que se haya cambiado desde el último paso confirmado. */
export function revert() { restore(last); changed(); }
export function resetHistory() { past = []; future = []; last = snap(); changed(); }
function swap(patches) {
  for (const p of patches) {
    const cur = canvas(p.c.width, p.c.height); cx(cur).drawImage(p.target, -p.x, -p.y);
    const g = cx(p.target); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    g.clearRect(p.x, p.y, p.c.width, p.c.height); g.drawImage(p.c, p.x, p.y); g.restore();
    p.c = cur; bump(p.target);
  }
}
export const canUndo = () => past.length > 0, canRedo = () => future.length > 0;
export function undo() { const e = past.pop(); if (!e) return null; swap(e.patches); restore(e.before); future.push(e); S.dirty = true; changed(); return e.label; }
export function redo() { const e = future.pop(); if (!e) return null; swap(e.patches); restore(e.after); past.push(e); S.dirty = true; changed(); return e.label; }

// ── Imagen derivada: original → ajustes → máscara ───────────────────────────
const cache = new Map();
export const live = new Set(); // capas que se están ajustando: se calculan en pequeño
const LIVE_SIDE = 1400;
const adjKey = (a) => (a ? JSON.stringify(a) : '');

function adjusted(l) {
  if (!l.adj || !Object.entries(l.adj).some(([k, v]) => v && k !== 'grain' && k !== 'ncol')) { const o = cache.get(l.id); if (o) o.a = null; return l.src; }
  const e = cache.get(l.id) || {}, small = live.has(l.id), key = adjKey(l.adj) + (small ? 's' : '');
  if (e.a && e.as === l.src && e.av === ver(l.src) && e.ak === key) return e.a;
  const k = small ? Math.min(1, LIVE_SIDE / Math.max(l.src.width, l.src.height)) : 1;
  Object.assign(e, { a: adjust(l.src, l.adj, Math.round(l.src.width * k), Math.round(l.src.height * k)), as: l.src, av: ver(l.src), ak: key });
  cache.set(l.id, e); return e.a;
}
/** Píxeles visibles de la capa. Puede tener menos resolución que `src` mientras se ajusta. */
export function image(l) {
  const a = adjusted(l);
  if (!l.mask) { const e = cache.get(l.id); if (e) e.c = null; return a; }
  const e = cache.get(l.id) || {};
  if (e.c && e.ca === a && e.cav === ver(a) && e.m === l.mask && e.mv === ver(l.mask)) return e.c;
  if (!e.c || e.c.width !== a.width || e.c.height !== a.height) e.c = canvas(a.width, a.height);
  const g = cx(e.c); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, a.width, a.height); g.drawImage(a, 0, 0);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(l.mask, 0, 0, a.width, a.height); g.globalCompositeOperation = 'source-over';
  Object.assign(e, { ca: a, cav: ver(a), m: l.mask, mv: ver(l.mask) }); bump(e.c);
  cache.set(l.id, e); return e.c;
}
/** Tras una pincelada: recalcula solo el rectángulo tocado de la copia con máscara. */
export function touch(l, target, r) {
  const e = cache.get(l.id), fresh = e?.c && l.mask && e.m === l.mask && !e.a && e.ca === l.src && e.mv === ver(l.mask) && e.cav === ver(l.src);
  bump(target);
  if (!fresh || e.c.width !== l.mask.width) return;
  const g = cx(e.c); g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  g.clearRect(r.x, r.y, r.w, r.h); g.drawImage(l.src, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(l.mask, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h); g.restore();
  e.mv = ver(l.mask); e.cav = ver(l.src); bump(e.c);
}
export function sweep() { const ids = new Set(S.layers.map((l) => l.id)); for (const k of cache.keys()) if (!ids.has(k)) cache.delete(k); }

const bcache = new WeakMap();
/** Caja del contenido visible, en píxeles de la capa. */
export function bounds(l) {
  const W = l.src.width, H = l.src.height, key = ver(l.src) + '/' + (l.mask ? ver(l.mask) : '-'), hit = bcache.get(l.mask || l.src);
  if (hit && hit.key === key && hit.src === l.src) return hit.b;
  const k = Math.min(1, 320 / Math.max(W, H)), t = canvas(Math.ceil(W * k), Math.ceil(H * k), { willReadFrequently: true }), g = cx(t);
  g.drawImage(l.src, 0, 0, t.width, t.height);
  if (l.mask) { g.globalCompositeOperation = 'destination-in'; g.drawImage(l.mask, 0, 0, t.width, t.height); }
  const r = alphaBounds(g.getImageData(0, 0, t.width, t.height).data, t.width, t.height), fx = W / t.width, fy = H / t.height;
  const b = r ? { x: r.x * fx, y: r.y * fy, w: r.w * fx, h: r.h * fy } : { x: 0, y: 0, w: W, h: H };
  b.empty = !r;
  bcache.set(l.mask || l.src, { key, src: l.src, b }); return b;
}

// ── Geometría ────────────────────────────────────────────────────────────────
export const matrix = (l) => mul(trs(l.x, l.y, l.rot, l.sx, l.sy), [1, 0, 0, 1, -l.src.width / 2, -l.src.height / 2]);
export const corners = (l, b = bounds(l)) => { const m = matrix(l); return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map((p) => apply(m, ...p)); };
export const box = (l) => boundsOf(corners(l));
/** Mantiene quieto en el documento un punto local mientras cambian escala, giro o tamaño. */
export function pin(l, px, py, dx, dy) { const [x, y] = apply(matrix(l), px, py); l.x += dx - x; l.y += dy - y; }

// ── Composición ──────────────────────────────────────────────────────────────
const pool = [];
function temp(i, w, h) { let c = pool[i]; if (!c) c = pool[i] = canvas(w, h); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } else cx(c).clearRect(0, 0, w, h); return c; }

function paint(g, M, l, over) {
  const m = mul(M, matrix(l)); g.setTransform(...m); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  if (over) g.drawImage(over.c, over.x, over.y, over.w, over.h); else g.drawImage(image(l), 0, 0, l.src.width, l.src.height);
}
function setShadow(g, l, k) {
  const s = l.shadow; if (!s) return;
  const n = parseInt(s.color.slice(1), 16); g.shadowColor = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${s.a})`;
  g.shadowBlur = s.blur * k; g.shadowOffsetX = s.x * k; g.shadowOffsetY = s.y * k;
}
/** Capa con su contorno y su brillo exterior, ya compuesta. */
function around(M, l, ov, k, W, H) {
  const t = temp(1, W, H), g = cx(t); g.save();
  if (l.glow) { // la capa se pinta fuera del lienzo y solo entra su sombra de color
    const far = 4 * (W + H + (l.src.width * Math.abs(l.sx) + l.src.height * Math.abs(l.sy)) * k), { color, size, a } = l.glow;
    g.shadowColor = color; g.shadowBlur = size * k; g.shadowOffsetX = far;
    for (let p = a * 3; p > .01; p--) { g.globalAlpha = Math.min(1, p); paint(g, [k, 0, 0, k, M[4] - far, M[5]], l, ov); }
    g.shadowColor = 'transparent'; g.globalAlpha = 1;
  }
  if (l.line) {
    const s = temp(2, W, H), q = cx(s), r = l.line.size * k, n = Math.min(64, Math.max(12, Math.ceil(r * 2.5))); q.save(); paint(q, M, l, ov); q.setTransform(1, 0, 0, 1, 0, 0); q.globalCompositeOperation = 'source-in'; q.fillStyle = l.line.color; q.fillRect(0, 0, W, H); q.restore();
    g.setTransform(1, 0, 0, 1, 0, 0); for (const z of r > 6 ? [1, .5] : [1]) for (let i = 0; i < n; i++) g.drawImage(s, Math.cos(i / n * 2 * Math.PI) * r * z, Math.sin(i / n * 2 * Math.PI) * r * z);
  }
  paint(g, M, l, ov); g.restore(); return t;
}
/** Dibuja el documento. k = píxeles de salida por píxel de documento. `over` sustituye la imagen de una capa (vista previa). */
export function composite(g, k, tx, ty, { over = null, clip = true, layers = S.layers, bg = S.bg } = {}) {
  const M = [k, 0, 0, k, tx, ty], W = g.canvas.width, H = g.canvas.height;
  g.save();
  if (clip) { g.setTransform(...M); g.beginPath(); g.rect(0, 0, S.w, S.h); g.clip(); }
  if (bg) { g.setTransform(...M); g.fillStyle = bg; g.fillRect(0, 0, S.w, S.h); }
  let base = null;
  for (const l of layers) {
    const isClip = l.clip && base;
    if (!isClip) base = l;
    if (!l.visible || (isClip && !base.visible)) continue;
    const ov = over && over.id === l.id ? over : null;
    g.save(); g.globalAlpha = l.opacity; g.globalCompositeOperation = l.blend;
    if (isClip) {
      const t = temp(0, W, H), tg = cx(t); tg.save(); paint(tg, M, l, ov);
      tg.globalCompositeOperation = 'destination-in'; paint(tg, M, base, over && over.id === base.id ? over : null); tg.restore();
      g.globalAlpha *= base.opacity; g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(t, 0, 0);
    } else if (l.glow || l.line) { const t = around(M, l, ov, k, W, H); g.setTransform(1, 0, 0, 1, 0, 0); setShadow(g, l, k); g.drawImage(t, 0, 0); } else { setShadow(g, l, k); paint(g, M, l, ov); }
    g.restore();
  }
  g.restore();
}

/** Resolución máxima a la que se puede exportar, como factor del tamaño del documento. */
export const maxExport = () => Math.min(MAX_SIDE / Math.max(S.w, S.h), Math.sqrt(MAX_AREA / (S.w * S.h)));
export function flatten(k, { bg = S.bg } = {}) {
  const c = canvas(S.w * k, S.h * k); composite(cx(c), c.width / S.w, 0, 0, { bg }); return c;
}

/** Une varias capas en una sola imagen, conservando la densidad de la más nítida. */
export function mergeLayers(ls, name) {
  const bs = ls.map((l) => { const b = box(l), s = l.shadow, m = (s ? s.blur * 2 + Math.max(Math.abs(s.x), Math.abs(s.y)) : 0) + (l.glow ? l.glow.size * 1.6 : 0) + (l.line ? l.line.size : 0) + 1; return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m }; });
  const u = boundsOf(bs.flatMap((b) => [[b.x, b.y], [b.x + b.w, b.y + b.h]]));
  let k = Math.max(1, ...ls.map((l) => 1 / Math.min(Math.abs(l.sx), Math.abs(l.sy)))); k = Math.min(k, 3); k *= fitScale(u.w * k, u.h * k);
  const c = canvas(u.w * k, u.h * k);
  const first = ls[0], keep = { blend: first.blend, clip: first.clip };
  composite(cx(c), k, -u.x * k, -u.y * k, { clip: false, bg: null, layers: ls.map((l, i) => (i ? l : { ...l, blend: 'source-over', clip: false })) });
  return makeLayer({ name, src: c, x: u.x + c.width / k / 2, y: u.y + c.height / k / 2, sx: 1 / k, sy: 1 / k, ...keep });
}

// ── Capas vectoriales y máscaras ─────────────────────────────────────────────
/** Redibuja texto y formas a su tamaño actual para que siempre se vean nítidos. */
export function refreshVector(l) {
  if (!l.data) return;
  const d = l.data, q = d.density || 1, ex = Math.abs(l.sx) * q, ey = Math.abs(l.sy) * q;
  if (l.kind === 'text') { d.px *= ey; d.stretch = ex / ey; } else { d.w *= ex; d.h *= ey; d.stretch = 1; }
  const r = rasterVector(l.kind, d); d.density = r.density; l.src = r.c;
  l.sx = Math.sign(l.sx) * d.stretch / r.density; l.sy = Math.sign(l.sy) / r.density;
}
export function rasterize(l) { if (!l.data) return false; l.kind = 'image'; l.data = null; return true; }
export function ownMask(l) {
  if (l.mask && l.mask.width === l.src.width && l.mask.height === l.src.height) return l.mask;
  const c = canvas(l.src.width, l.src.height), g = cx(c);
  if (l.mask) g.drawImage(l.mask, 0, 0, c.width, c.height); else { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  l.mask = c; return c;
}
/** Fija los ajustes de color en los píxeles antes de pintar o clonar sobre ellos. */
export function bakeAdjust(l) { live.delete(l.id); const a = adjusted(l); if (a !== l.src) { l.src = copy(a); } l.adj = null; }
