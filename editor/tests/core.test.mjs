import test from 'node:test';
import assert from 'node:assert/strict';
import { mul, inv, apply, trs, homography, convex, meshPoint } from '../js/geom.js';
import { floodSelect, alphaBounds, guidedFilter } from '../js/pixels.js';
import { inpaint } from '../js/inpaint-core.js';

const near = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} ≠ ${b}`));

test('la inversa deshace la matriz de una capa', () => {
  const m = trs(120, -40, .7, -2, 3); near(apply(mul(inv(m), m), 13, 57), [13, 57]);
});
test('la homografía lleva las esquinas a su sitio', () => {
  const q = [[3, 5], [110, -8], [95, 130], [-12, 90]], H = homography(q);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => { const w = H[6] * u + H[7] * v + H[8]; near([(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w], q[i], 1e-6); });
});
test('detecta cuadriláteros cruzados', () => {
  assert.equal(convex([[0, 0], [1, 0], [1, 1], [0, 1]]), true); assert.equal(convex([[0, 0], [1, 1], [1, 0], [0, 1]]), false);
});
test('una malla sin tocar no deforma', () => {
  const p = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) p.push([i * 30, j * 20]);
  near(meshPoint(p, 4, .37, .81), [.37 * 90, .81 * 60], 1e-4); near(meshPoint(p, 4, 1, 1), [90, 60], 1e-3);
});
test('la varita respeta la zona unida', () => {
  const w = 7, h = 3, a = new Uint8ClampedArray(w * h * 4).fill(255); for (let y = 0; y < h; y++) a.set([0, 0, 0, 255], (y * w + 3) * 4);
  const n = (r) => r.reduce((s, v) => s + (v ? 1 : 0), 0);
  assert.equal(n(floodSelect(a, w, h, 0, 0, 10, true)), 9); assert.equal(n(floodSelect(a, w, h, 0, 0, 10, false)), 18);
});
test('caja del contenido visible', () => {
  const a = new Uint8ClampedArray(10 * 10 * 4); assert.equal(alphaBounds(a, 10, 10), null);
  a[(4 * 10 + 2) * 4 + 3] = 255; a[(7 * 10 + 6) * 4 + 3] = 255; assert.deepEqual(alphaBounds(a, 10, 10), { x: 2, y: 4, w: 5, h: 4 });
});
test('el filtro guiado pega la máscara al borde real', () => {
  const w = 40, h = 20, a = new Uint8ClampedArray(w * h * 4).fill(255), p = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = x < 20 ? 20 : 230, i = y * w + x; a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v; p[i] = Math.min(1, Math.max(0, (x - 14) / 12)); }
  const q = guidedFilter(a, w, h, p, 6, 1e-4), row = 10 * w; assert.ok(q[row + 20] - q[row + 19] > .3);
});
test('el relleno borra una mancha y no toca el resto', () => {
  const w = 90, h = 80, a = new Uint8ClampedArray(w * h * 4), hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = ((x >> 2) & 1) * 60 + 90; a.set([v, v, v, 255], (y * w + x) * 4); }
  const clean = a.slice();
  for (let y = 30; y < 50; y++) for (let x = 35; x < 55; x++) { hole[y * w + x] = 1; a.set([255, 0, 0, 255], (y * w + x) * 4); }
  const out = inpaint(a, w, h, hole); let e = 0, n = 0;
  for (let i = 0; i < w * h; i++) if (hole[i]) { e += Math.abs(out[i * 4] - clean[i * 4]); n++; } else assert.equal(out[i * 4], clean[i * 4]);
  assert.ok(e / n < 15, 'error medio ' + e / n);
});
