// Operaciones de píxeles puras (sin DOM salvo guidedRefine, que lee un canvas).

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w; let s = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) s += src[o + x];
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - r), b = Math.min(w - 1, x + r);
      tmp[o + x] = s / (b - a + 1);
      if (x + r + 1 < w) s += src[o + x + r + 1];
      if (x - r >= 0) s -= src[o + x - r];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) s += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - r), b = Math.min(h - 1, y + r);
      out[y * w + x] = s / (b - a + 1);
      if (y + r + 1 < h) s += tmp[(y + r + 1) * w + x];
      if (y - r >= 0) s -= tmp[(y - r) * w + x];
    }
  }
  return out;
}

export function resizeFloat(src, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + .5) * sh / h - .5)), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + .5) * sw / w - .5)), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx, b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * w + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Filtro guiado en color: ajusta una máscara de baja resolución a los bordes reales de la foto. */
export function guidedFilter(rgba, w, h, p, r, eps) {
  const n = w * h, I = [0, 1, 2].map((c) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = rgba[i * 4 + c] / 255; return a; });
  const bb = (a) => boxBlur(a, w, h, r), mul = (a, b) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = a[i] * b[i]; return o; };
  const m = I.map(bb), mp = bb(p), mip = I.map((a) => bb(mul(a, p)));
  const pairs = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]], v = pairs.map(([a, b]) => bb(mul(I[a], I[b])));
  const A = [0, 1, 2].map(() => new Float32Array(n)), B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = pairs.map(([a, b], k) => v[k][i] - m[a][i] * m[b][i]);
    const rr = c[0] + eps, rg = c[1], rb = c[2], gg = c[3] + eps, gb = c[4], bbv = c[5] + eps;
    const c0 = mip[0][i] - m[0][i] * mp[i], c1 = mip[1][i] - m[1][i] * mp[i], c2 = mip[2][i] - m[2][i] * mp[i];
    const i00 = gg * bbv - gb * gb, i01 = gb * rb - rg * bbv, i02 = rg * gb - gg * rb;
    const i11 = rr * bbv - rb * rb, i12 = rb * rg - rr * gb, i22 = rr * gg - rg * rg;
    const d = 1 / (i00 * rr + i01 * rg + i02 * rb);
    const a0 = (i00 * c0 + i01 * c1 + i02 * c2) * d, a1 = (i01 * c0 + i11 * c1 + i12 * c2) * d, a2 = (i02 * c0 + i12 * c1 + i22 * c2) * d;
    A[0][i] = a0; A[1][i] = a1; A[2][i] = a2;
    B[i] = mp[i] - a0 * m[0][i] - a1 * m[1][i] - a2 * m[2][i];
  }
  const ma = A.map(bb), mb = bb(B), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = ma[0][i] * I[0][i] + ma[1][i] * I[1][i] + ma[2][i] * I[2][i] + mb[i];
  return out;
}

export function guidedRefine(canvas, mask) {
  const w = canvas.width, h = canvas.height;
  const rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const p = resizeFloat(mask.data, mask.w, mask.h, w, h);
  for (let i = 0; i < p.length; i++) p[i] = smooth(.25, .75, p[i]);
  const r = Math.max(2, Math.round(Math.max(w, h) / 130));
  const q = guidedFilter(rgba, w, h, p, r, 4e-4);
  for (let i = 0; i < q.length; i++) q[i] = smooth(.12, .88, q[i]);
  return { data: q, w, h };
}

/** Relleno por color. Devuelve Uint8Array 0/255. */
export function floodSelect(rgba, w, h, sx, sy, tol, contiguous = true) {
  const out = new Uint8Array(w * h), s = (sy * w + sx) * 4, R = rgba[s], G = rgba[s + 1], B = rgba[s + 2], A = rgba[s + 3];
  const lim = tol * tol * 3;
  const ok = (i) => {
    const j = i * 4, dr = rgba[j] - R, dg = rgba[j + 1] - G, db = rgba[j + 2] - B, da = rgba[j + 3] - A;
    return dr * dr + dg * dg + db * db + da * da <= lim;
  };
  if (!contiguous) { for (let i = 0; i < out.length; i++) if (ok(i)) out[i] = 255; return out; }
  const stack = [sy * w + sx];
  while (stack.length) {
    const i = stack.pop(); if (out[i] || !ok(i)) continue;
    const row = i - (i % w); let a = i, b = i;
    while (a > row && !out[a - 1] && ok(a - 1)) a--;
    while (b < row + w - 1 && !out[b + 1] && ok(b + 1)) b++;
    for (let k = a; k <= b; k++) out[k] = 255;
    for (const d of [-w, w]) {
      let open = false;
      for (let k = a + d; k <= b + d; k++) {
        if (k < 0 || k >= out.length) break;
        const good = !out[k] && ok(k);
        if (good && !open) stack.push(k);
        open = good;
      }
    }
  }
  return out;
}

/** Caja que contiene alfa > umbral, en píxeles; null si está vacía. */
export function alphaBounds(rgba, w, h, t = 8) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > t) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
