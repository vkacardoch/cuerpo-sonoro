// Relleno según contenido: PatchMatch multiescala con votación (Wexler et al. / Barnes et al.).
const R = 3, NEAR = 1200;

function down(L) {
  const w = Math.max(1, L.w >> 1), h = Math.max(1, L.h >> 1), rgb = new Float32Array(w * h * 3), hole = new Uint8Array(w * h), bad = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0, hn = 0, bn = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const q = Math.min(L.h - 1, y * 2 + j) * L.w + Math.min(L.w - 1, x * 2 + i);
      if (L.hole[q]) { hn++; continue; }
      if (L.bad[q]) bn++;
      r += L.rgb[q * 3]; g += L.rgb[q * 3 + 1]; b += L.rgb[q * 3 + 2]; n++;
    }
    const o = y * w + x;
    hole[o] = hn >= 2 ? 1 : 0; bad[o] = bn ? 1 : 0;
    if (n) { rgb[o * 3] = r / n; rgb[o * 3 + 1] = g / n; rgb[o * 3 + 2] = b / n; }
  }
  return { w, h, rgb, hole, bad };
}

function solve(L, prev, iters, rnd) {
  const { w, h, rgb, hole, bad } = L, n = w * h;
  // Fuentes válidas: el parche entero dentro de la imagen y sin hueco.
  const sum = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, s = 0; x < w; x++) { s += hole[y * w + x] | bad[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + s; }
  const valid = new Uint8Array(n), list = [];
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) {
    const a = (y - R) * (w + 1), b = (y + R + 1) * (w + 1);
    if (sum[b + x + R + 1] - sum[b + x - R] - sum[a + x + R + 1] + sum[a + x - R] === 0) { valid[y * w + x] = 1; list.push(y * w + x); }
  }
  if (list.length < 8) return null;
  // Parches que tocan el hueco.
  const act = new Uint8Array(n), T = [];
  let hx0 = w, hx1 = 0, hy0 = h, hy1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (hole[y * w + x]) {
    if (x < hx0) hx0 = x; if (x > hx1) hx1 = x; if (y < hy0) hy0 = y; if (y > hy1) hy1 = y;
    for (let j = Math.max(0, y - R); j <= Math.min(h - 1, y + R); j++) act.fill(1, j * w + Math.max(0, x - R), j * w + Math.min(w - 1, x + R) + 1);
  }
  for (let y = Math.max(0, hy0 - R); y <= Math.min(h - 1, hy1 + R); y++) for (let x = Math.max(0, hx0 - R); x <= Math.min(w - 1, hx1 + R); x++) if (act[y * w + x]) T.push(y * w + x);
  // Distancia al borde del hueco: los parches cercanos a lo conocido pesan más.
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) dist[i] = hole[i] ? 1e6 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) dist[i] = Math.min(dist[i], dist[i - 1] + 1); if (y) dist[i] = Math.min(dist[i], dist[i - w] + 1); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1); if (y < h - 1) dist[i] = Math.min(dist[i], dist[i + w] + 1); }

  const nn = new Int32Array(n).fill(-1), cost = new Float32Array(n);
  const span = 1 / Math.max(w, h);
  // Entre dos parches parecidos gana el más cercano: evita traer objetos de otra zona.
  const far = (t, s) => { const dx = ((t % w) - (s % w)) * span, dy = (((t / w) | 0) - ((s / w) | 0)) * span; return NEAR * Math.sqrt(dx * dx + dy * dy); };
  const D = (t, s, best) => {
    const tx = t % w, ty = (t / w) | 0, sx = s % w, sy = (s / w) | 0, pen = far(t, s);
    let d = 0, c = 0;
    for (let j = -R; j <= R; j++) {
      const yy = ty + j; if (yy < 0 || yy >= h) continue;
      let a = (yy * w + tx - R) * 3, b = ((sy + j) * w + sx - R) * 3;
      for (let i = -R; i <= R; i++, a += 3, b += 3) {
        const xx = tx + i; if (xx < 0 || xx >= w) continue;
        const k = hole[yy * w + xx] ? 1 : 5;
        const r = rgb[a] - rgb[b], g = rgb[a + 1] - rgb[b + 1], l = rgb[a + 2] - rgb[b + 2];
        d += k * (r * r + g * g + l * l); c += k;
      }
      if (d > (best - pen) * 245) return Infinity;
    }
    return d / c + pen;
  };
  const pick = () => list[(rnd() * list.length) | 0];
  if (prev) {
    for (const t of T) {
      const x = t % w, y = (t / w) | 0, px = Math.min(prev.w - 1, x >> 1), py = Math.min(prev.h - 1, y >> 1), p = prev.nn[py * prev.w + px];
      if (hole[t]) { const q = (py * prev.w + px) * 3; rgb[t * 3] = prev.rgb[q]; rgb[t * 3 + 1] = prev.rgb[q + 1]; rgb[t * 3 + 2] = prev.rgb[q + 2]; }
      if (p >= 0) {
        const sx = Math.min(w - 1 - R, (p % prev.w) * 2 + (x & 1)), sy = Math.min(h - 1 - R, ((p / prev.w) | 0) * 2 + (y & 1));
        if (sx >= R && sy >= R && valid[sy * w + sx]) nn[t] = sy * w + sx;
      }
      if (nn[t] < 0) nn[t] = pick();
    }
    vote(1);
  } else {
    // Inicio en el nivel más pequeño: se pela el hueco de fuera hacia dentro y cada
    // píxel copia el centro del parche cuya parte ya conocida coincide mejor.
    const known = Uint8Array.from(hole, (v) => 1 - v), left = new Set(T.filter((t) => hole[t]));
    const src = list.length > 6000 ? list.filter((_, i) => i % Math.ceil(list.length / 6000) === 0) : list;
    while (left.size) {
      let bt = -1, bc = -1;
      for (const t of left) {
        const x = t % w, y = (t / w) | 0; let c = 0;
        for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const xx = x + i, yy = y + j; if (xx >= 0 && yy >= 0 && xx < w && yy < h && known[yy * w + xx]) c++; }
        if (c > bc) { bc = c; bt = t; }
      }
      const x = bt % w, y = (bt / w) | 0; let best = Infinity, bs = src[0];
      for (const s of src) {
        let d = far(bt, s) * bc;
        for (let j = -R; j <= R && d < best; j++) for (let i = -R; i <= R; i++) {
          const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h || !known[yy * w + xx]) continue;
          const a = (yy * w + xx) * 3, b = (s + j * w + i) * 3, k = hole[yy * w + xx] ? .5 : 1;
          const r = rgb[a] - rgb[b], g = rgb[a + 1] - rgb[b + 1], l = rgb[a + 2] - rgb[b + 2]; d += k * (r * r + g * g + l * l);
        }
        if (d < best) { best = d; bs = s; }
      }
      nn[bt] = bs; rgb[bt * 3] = rgb[bs * 3]; rgb[bt * 3 + 1] = rgb[bs * 3 + 1]; rgb[bt * 3 + 2] = rgb[bs * 3 + 2];
      known[bt] = 1; left.delete(bt);
    }
    for (const t of T) if (nn[t] < 0) nn[t] = valid[t] ? t : pick();
  }

  function vote(sharp) {
    const acc = new Float32Array(n * 3), wt = new Float32Array(n);
    for (const t of T) {
      const s = nn[t], tx = t % w, ty = (t / w) | 0, sx = s % w, sy = (s / w) | 0;
      const k = Math.pow(1.35, -Math.min(60, dist[t])) * (sharp ? 1 : Math.exp(-cost[t] / 700)) + 1e-9;
      for (let j = -R; j <= R; j++) {
        const yy = ty + j; if (yy < 0 || yy >= h) continue;
        for (let i = -R; i <= R; i++) {
          const xx = tx + i; if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx; if (!hole[q]) continue;
          const p = ((sy + j) * w + sx + i) * 3, kk = k * (i === 0 && j === 0 ? 6 : 1 / (1 + i * i + j * j));
          acc[q * 3] += rgb[p] * kk; acc[q * 3 + 1] += rgb[p + 1] * kk; acc[q * 3 + 2] += rgb[p + 2] * kk; wt[q] += kk;
        }
      }
    }
    for (const t of T) if (hole[t] && wt[t] > 0) { rgb[t * 3] = acc[t * 3] / wt[t]; rgb[t * 3 + 1] = acc[t * 3 + 1] / wt[t]; rgb[t * 3 + 2] = acc[t * 3 + 2] / wt[t]; }
  }

  const big = T.length > 6e4;
  for (let it = 0; it < iters; it++) {
    for (const t of T) cost[t] = D(t, nn[t], Infinity);
    for (let pass = 0; pass < (big ? 1 : 2); pass++) {
      const rev = (it + pass) & 1, step = rev ? -1 : 1;
      for (let k = rev ? T.length - 1 : 0; k >= 0 && k < T.length; k += step) {
        const t = T[k], x = t % w;
        for (const d of [-step, -step * w]) {
          const q = t + d;
          if (q < 0 || q >= n || nn[q] < 0 || (Math.abs(d) === 1 && Math.abs((q % w) - x) !== 1)) continue;
          const s = nn[q] - d;
          if (s >= 0 && s < n && valid[s] && s !== nn[t]) { const c = D(t, s, cost[t]); if (c < cost[t]) { cost[t] = c; nn[t] = s; } }
        }
        for (let rad = big ? 16 : Math.max(w, h); rad >= 1; rad = big ? rad >> 2 : rad >> 1) {
          const sx = (nn[t] % w) + (((rnd() * 2 - 1) * rad) | 0), sy = ((nn[t] / w) | 0) + (((rnd() * 2 - 1) * rad) | 0);
          if (sx < R || sy < R || sx >= w - R || sy >= h - R || !valid[sy * w + sx]) continue;
          const c = D(t, sy * w + sx, cost[t]); if (c < cost[t]) { cost[t] = c; nn[t] = sy * w + sx; }
        }
      }
    }
    vote(0);
  }
  return { w, h, rgb, nn };
}

/** Une las costuras: conserva el detalle copiado pero ajusta el tono para que encaje con el borde (Poisson). */
function blendSeams(L, nn) {
  const { w, h, rgb, hole } = L, T = [];
  for (let i = 0; i < hole.length; i++) if (hole[i]) T.push(i);
  const N = T.length, g = new Float32Array(N * 3), cnt = new Uint8Array(N), nb = new Int32Array(N * 4).fill(-1);
  for (let k = 0; k < N; k++) {
    const i = T[k], x = i % w, y = (i / w) | 0, s = nn[i];
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy], q) => {
      if (x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) return;
      const j = i + dx + dy * w, a = s, b = s + dx + dy * w, sj = nn[j] >= 0 ? nn[j] : -1; nb[k * 4 + q] = j; cnt[k]++;
      for (let c = 0; c < 3; c++) {
        let d = rgb0(a, c) - rgb0(b, c);
        if (hole[j] && sj >= 0) d = (d + rgb0(sj - dx - dy * w, c) - rgb0(sj, c)) / 2;
        g[k * 3 + c] += d;
      }
    });
  }
  function rgb0(i, c) { return rgb[i * 3 + c]; }
  const iters = Math.min(260, Math.max(60, Math.round(6e7 / N))), om = 1.9;
  for (let it = 0; it < iters; it++) for (let kk = 0; kk < N; kk++) {
    const k = it & 1 ? N - 1 - kk : kk, i = T[k] * 3;
    for (let c = 0; c < 3; c++) {
      let s = g[k * 3 + c]; for (let q = 0; q < 4; q++) { const j = nb[k * 4 + q]; if (j >= 0) s += rgb[j * 3 + c]; }
      rgb[i + c] += om * (s / cnt[k] - rgb[i + c]);
    }
  }
}

/** Rellena `hole` (1 = quitar) dentro de `rgba`. Modifica y devuelve rgba; null si no hay de dónde copiar. */
export function inpaint(rgba, w, h, hole, onProgress = () => {}, seed = 1234567) {
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const n = w * h, rgb = new Float32Array(n * 3), bad = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; bad[i] = rgba[i * 4 + 3] < 250 ? 1 : 0; count += hole[i]; }
  if (!count) return rgba;
  const levels = [{ w, h, rgb, hole, bad }];
  for (;;) {
    const L = levels[levels.length - 1];
    if (Math.min(L.w, L.h) < 40) break;
    let c = 0; for (const v of L.hole) c += v;
    if (c < 60) break;
    levels.push(down(L));
  }
  let prev = null;
  for (let k = levels.length - 1; k >= 0; k--) {
    let c = 0; for (const v of levels[k].hole) c += v;
    prev = solve(levels[k], prev, c > 1.5e5 ? 1 : c > 4e4 ? 2 : c > 1e4 ? 5 : 10, rnd) || prev;
    onProgress((levels.length - k) / levels.length);
  }
  if (!prev || prev.w !== w) return null;
  blendSeams({ w, h, rgb: prev.rgb, hole }, prev.nn);
  for (let i = 0; i < n; i++) if (hole[i]) { rgba[i * 4] = prev.rgb[i * 3]; rgba[i * 4 + 1] = prev.rgb[i * 3 + 1]; rgba[i * 4 + 2] = prev.rgb[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
  return rgba;
}
