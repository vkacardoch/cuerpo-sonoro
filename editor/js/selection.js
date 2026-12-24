// Selección: una máscara de alfa pegada a la capa activa.
import { S, image, commit, makeLayer, insert, index, matrix, pin, rasterize, bounds } from './doc.js';
import { canvas, cx, copy } from './util.js';
import { apply, mul } from './geom.js';
import { ver, bump } from './versions.js';
import { adjust } from './gl.js';
import { alphaBounds, floodSelect } from './pixels.js';
import { segmentObject, segmentPerson } from './ai.js';

const SIDE = 2600;
const kOf = (l) => Math.min(1, SIDE / Math.max(l.src.width, l.src.height));
export const current = (l) => (S.sel && l && S.sel.id === l.id ? S.sel : null);
export function scaleOf(l) { return kOf(l); }
/** Selección nueva o copia de la actual, lista para modificar. */
export function draft(l) {
  const s = current(l), k = kOf(l);
  return { id: l.id, c: s ? copy(s.c) : canvas(l.src.width * k, l.src.height * k) };
}
/** draw(g) dibuja en píxeles de la capa. */
export function add(l, draw, sub) {
  const d = draft(l), g = cx(d.c), k = d.c.width / l.src.width; g.save(); g.scale(k, d.c.height / l.src.height);
  g.globalCompositeOperation = sub ? 'destination-out' : 'source-over'; g.fillStyle = '#fff'; draw(g); g.restore();
  S.sel = d; commit('Selección');
}
export function invert(l) {
  const s = draft(l), c = canvas(s.c.width, s.c.height), g = cx(c); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-out'; g.drawImage(s.c, 0, 0); S.sel = { id: l.id, c }; commit('Invertir selección');
}
export function clear() { if (S.sel) { S.sel = null; commit('Quitar selección'); } }

let fk = '', fc = null, fs = null;
export function feathered(s, f) {
  if (!f) return s.c;
  const key = f + '/' + ver(s.c); if (fs === s.c && fk === key) return fc;
  fs = s.c; fk = key; return fc = adjust(s.c, { blur: f * .0012 });
}
export function isEmpty(l) {
  const s = current(l); if (!s) return true;
  const t = copy(s.c, 200, 200); return !alphaBounds(cx(t).getImageData(0, 0, 200, 200).data, 200, 200, 20);
}

// ── Automáticas ──────────────────────────────────────────────────────────────
let px = null;
/** Copia pequeña y opaca de lo que se ve de la capa, para analizarla. */
export function proxy(l, side = 1024) {
  const im = image(l), key = side + '/' + ver(im); if (px && px.im === im && px.key === key) return px.c;
  const k = Math.min(1, side / Math.max(im.width, im.height)), c = canvas(im.width * k, im.height * k, { willReadFrequently: true }), g = cx(c);
  g.fillStyle = '#808080'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
  px = { im, key, c }; return c;
}
function fromMask(l, data, w, h, sub, scale) {
  const c = canvas(w, h), g = cx(c), id = g.createImageData(w, h);
  for (let i = 0; i < data.length; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255; id.data[i * 4 + 3] = data[i] * scale; }
  g.putImageData(id, 0, 0); add(l, (k) => { k.imageSmoothingQuality = 'high'; k.drawImage(c, 0, 0, l.src.width, l.src.height); }, sub);
}
export async function object(l, x, y, sub) { const r = await segmentObject(proxy(l), x / l.src.width, y / l.src.height); fromMask(l, r.data, r.w, r.h, sub, 255); }
export async function person(l, sub) {
  const r = await segmentPerson(proxy(l)); let n = 0; for (const v of r.data) if (v > .5) n++;
  if (n < r.data.length * .003) return false; fromMask(l, r.data, r.w, r.h, sub, 255); return true;
}
export function wand(l, x, y, tol, contiguous, sub) {
  const im = image(l), k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = canvas(im.width * k, im.height * k, { willReadFrequently: true }), g = cx(c);
  g.drawImage(im, 0, 0, c.width, c.height);
  const u = Math.floor(x / l.src.width * c.width), v = Math.floor(y / l.src.height * c.height);
  if (u < 0 || v < 0 || u >= c.width || v >= c.height) return;
  fromMask(l, floodSelect(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, u, v, tol, contiguous), c.width, c.height, sub, 1);
}

// ── Acciones ─────────────────────────────────────────────────────────────────
function maskWith(l, sel, op) {
  const c = canvas(l.src.width, l.src.height), g = cx(c); g.imageSmoothingQuality = 'high';
  if (l.mask) g.drawImage(l.mask, 0, 0, c.width, c.height); else { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.globalCompositeOperation = op; g.drawImage(sel, 0, 0, c.width, c.height); l.mask = c;
}
export function keepSel(l, f) { const s = feathered(current(l), f); rasterize(l); maskWith(l, s, 'destination-in'); S.sel = null; commit('Recortar'); }
export function eraseSel(l, f) { const s = feathered(current(l), f); rasterize(l); maskWith(l, s, 'destination-out'); S.sel = null; commit('Borrar selección'); }
export function lift(l, f, cut) {
  const s = feathered(current(l), f), im = image(l), k = im.width / l.src.width;
  const t = copy(s, Math.min(600, s.width), Math.min(600, s.height)), b = alphaBounds(cx(t).getImageData(0, 0, t.width, t.height).data, t.width, t.height, 1);
  if (!b) return null;
  const fx = im.width / t.width, fy = im.height / t.height, x = Math.max(0, Math.floor((b.x - 1) * fx)), y = Math.max(0, Math.floor((b.y - 1) * fy));
  const w = Math.min(im.width - x, Math.ceil((b.w + 2) * fx)), h = Math.min(im.height - y, Math.ceil((b.h + 2) * fy));
  const c = canvas(w, h), g = cx(c); g.drawImage(im, -x, -y); g.globalCompositeOperation = 'destination-in'; g.imageSmoothingQuality = 'high'; g.drawImage(s, -x, -y, im.width, im.height);
  const n = makeLayer({ ...l, id: makeLayer({}).id, name: 'Recorte de ' + l.name, kind: 'image', data: null, src: c, mask: null, adj: null, locked: false, clip: false, sx: l.sx / k, sy: l.sy / k, shadow: null });
  pin(n, 0, 0, ...apply(matrix(l), x / k, y / k));
  if (cut) { rasterize(l); maskWith(l, s, 'destination-out'); }
  insert(n, index(l) + 1); commit(cut ? 'Separar en capa' : 'Copiar en capa nueva'); return n;
}

// ── Dibujo ───────────────────────────────────────────────────────────────────
let tint = null, ring = null;
export function overlay(o, V, l, f) {
  const s = current(l); if (!s) return;
  const c = feathered(s, f), d = V.dpr, W = o.canvas.width, H = o.canvas.height;
  if (!tint || tint.width !== W || tint.height !== H) tint = canvas(W, H);
  const g = cx(tint); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
  g.setTransform(...mul([V.s * d, 0, 0, V.s * d, V.tx * d, V.ty * d], matrix(l))); g.drawImage(c, 0, 0, l.src.width, l.src.height);
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-in';
  const flat = (col) => { g.fillStyle = col; g.fillRect(0, 0, W, H); };
  if (!ring || ring.width !== W || ring.height !== H) ring = canvas(W, H);
  const r = cx(ring); r.globalCompositeOperation = 'source-over'; r.clearRect(0, 0, W, H); flat('#fff');
  // Contorno: la silueta desplazada en ocho direcciones menos su interior. Se ve aunque el objeto sea rojo.
  for (let i = 0; i < 8; i++) r.drawImage(tint, Math.cos(i * Math.PI / 4) * 1.6 * d, Math.sin(i * Math.PI / 4) * 1.6 * d);
  r.globalCompositeOperation = 'destination-out'; r.drawImage(tint, 0, 0); flat('#e5281b');
  o.save(); o.setTransform(1, 0, 0, 1, 0, 0); o.globalAlpha = .5; o.drawImage(tint, 0, 0); o.globalAlpha = 1; o.shadowColor = '#000'; o.shadowBlur = 2 * d; o.drawImage(ring, 0, 0); o.restore();
}
