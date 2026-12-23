import test from 'node:test';
import assert from 'node:assert/strict';
import { BodyCore, oklch } from '../src/body-core.js';

const W = 256, H = 144, mask = f => Float32Array.from({ length: W * H }, (_, i) => f(i % W + .5, ((i / W) | 0) + .5));
const settle = (m, n = 12) => { const c = new BodyCore(); c.invert = false; let r; for (let i = 1; i <= n; i++) r = c.process(m, W, H, i * 33, true); return r; };
const disc = (x, y, cx, cy, r) => Math.min(1, Math.max(0, .5 - (Math.hypot(x - cx, y - cy) - r) / 4));

test('distancia a un disco, precisa y con signo', () => {
  const r = settle(mask((x, y) => disc(x, y, 128, 72, 30))); let worst = 0;
  for (let y = 2; y < r.gh - 2; y++) for (let x = 2; x < r.gw - 2; x++) {
    const real = Math.hypot((x + .5) * W / r.gw - 128, (y + .5) * H / r.gh - 72) - 30;
    if (real > -22) worst = Math.max(worst, Math.abs(r.field[y * r.gw + x] * W - real));
  }
  assert.ok(worst < 1.8, `error=${worst}px`); assert.ok(r.feat.has && Math.abs(r.feat.cx - .5) < .01);
});
test('una zona dudosa no aplana el campo', () => {
  const r = settle(mask((x, y) => (x < 60 && y > 90 ? .5 + .004 * Math.sin(x * .02) : disc(x, y, 150, 72, 40))));
  assert.ok(r.field.filter(v => Math.abs(v) < .002).length / r.field.length < .04);
});
test('ignora manchas sueltas y espera con un círculo si no hay nadie', () => {
  const r = settle(mask((x, y) => Math.max(disc(x, y, 160, 72, 40), disc(x, y, 12, 12, 4))));
  assert.ok(r.feat.x0 > .4);
  const e = settle(mask(() => 0), 60); assert.equal(e.feat.has, false); assert.ok(e.field.every(Number.isFinite));
});
test('procesar un cuadro es barato', () => {
  const c = new BodyCore(), m = mask((x, y) => disc(x, y, 128, 72, 40)); for (let i = 0; i < 40; i++) c.process(m, W, H, i * 33, true);
  const t = performance.now(); for (let i = 0; i < 60; i++) c.process(m, W, H, 2000 + i * 33, true);
  const ms = (performance.now() - t) / 60; console.log(`campo: ${ms.toFixed(2)} ms`); assert.ok(ms < 12);
});
test('los acentos siempre caben en sRGB', () => { for (let h = 0; h < 360; h += 7) assert.ok(oklch(.7, .2, h).every(v => v >= 0 && v <= 1)); });
