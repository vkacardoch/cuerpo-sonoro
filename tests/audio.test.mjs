// node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Analyzer, detectPitch } from '../src/audio.js';

const SR = 48000, N = 2048;
function spectrum(x) { // ventana Blackman + FFT, igual que AnalyserNode
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = x[i] * (0.42 - 0.5 * Math.cos(2 * Math.PI * i / N) + 0.08 * Math.cos(4 * Math.PI * i / N));
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) [re[i], re[j]] = [re[j], re[i]]; }
  for (let l = 2; l <= N; l <<= 1) for (let i = 0; i < N; i += l) for (let k = 0; k < l / 2; k++) {
    const a = -2 * Math.PI * k / l, c = Math.cos(a), s = Math.sin(a), p = i + k, q = p + l / 2;
    const r = re[q] * c - im[q] * s, m = re[q] * s + im[q] * c; re[q] = re[p] - r; im[q] = im[p] - m; re[p] += r; im[p] += m;
  }
  return Float32Array.from({ length: N / 2 }, (_, i) => 20 * Math.log10(Math.hypot(re[i], im[i]) / N + 1e-12));
}
function run(signal, secs, fps = 60, each) {
  const an = new Analyzer(SR, N), buf = new Float32Array(N); let o;
  for (let f = 1; f < secs * fps; f++) {
    const end = Math.round(f / fps * SR);
    for (let i = 0; i < N; i++) { const n = end - N + i; buf[i] = n < 0 ? 0 : signal(n / SR); }
    o = an.update(spectrum(buf), buf, f / fps, 1 / fps); each?.(o, f / fps);
  }
  return o;
}
let seed = 1; const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
const drums = bpm => t => {
  const p = 60 / bpm, k = t % p, h = t % (p / 2);
  return 0.5 * Math.sin(2 * Math.PI * (50 * k + 6 * (1 - Math.exp(-k * 30)))) * Math.exp(-k * 14) + 0.08 * noise() * Math.exp(-h * 60) + 0.05 * Math.sin(2 * Math.PI * 220 * t);
};

for (const [bpm, fps] of [[84, 60], [120, 60], [128, 30], [140, 60]])
  test(`tempo ${bpm} bpm a ${fps} fps, con fase alineada`, () => {
    let kicks = 0; const err = [];
    const o = run(drums(bpm), 14, fps, (o, t) => { if (t > 8) { if (o.kickHit) kicks++; if (o.tick) { const e = (t * bpm / 60 + 0.5) % 1 - 0.5; err.push(Math.abs(e) * 60 / bpm); } } });
    assert.ok(Math.abs(o.bpm - bpm) < 2.5, `bpm=${o.bpm}`);
    assert.ok(o.conf > 0.4, `conf=${o.conf}`);
    assert.ok(Math.abs(kicks - 6 * bpm / 60) <= 1.5, `golpes=${kicks}`);
    assert.ok(Math.max(...err) < 0.09, `desfase=${Math.max(...err)}`);
  });

test('altura de la voz', () => {
  for (const f of [98, 220, 440, 880]) {
    const x = Float32Array.from({ length: N }, (_, i) => 0.2 * Math.sin(2 * Math.PI * f * i / SR) + 0.1 * Math.sin(4 * Math.PI * f * i / SR));
    assert.ok(Math.abs(detectPitch(x, SR)[0] / f - 1) < 0.02, `${f} -> ${detectPitch(x, SR)[0]}`);
  }
});

test('el ruido de sala no mueve nada', () => {
  let max = 0, kicks = 0;
  run(() => 0.0006 * noise(), 8, 60, (o, t) => { if (t > 2) { max = Math.max(max, o.level); if (o.kickHit) kicks++; } });
  assert.ok(max < 0.08, `nivel=${max}`); assert.equal(kicks, 0);
});

test('volumen bajo y alto se ven parecido (ganancia automática)', () => {
  const lv = g => { let s = 0, n = 0; run(t => g * drums(120)(t), 8, 60, (o, t) => { if (t > 4) { s += o.level; n++; } }); return s / n; };
  const a = lv(1), b = lv(0.06);
  assert.ok(b / a > 0.6, `alto=${a} bajo=${b}`);
});
