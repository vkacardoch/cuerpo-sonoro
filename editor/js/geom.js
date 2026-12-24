// Matrices afines [a,b,c,d,e,f] (misma convención que canvas), homografías y mallas.
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const inv = (m) => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const trs = (x, y, rot, sx, sy) => { const c = Math.cos(rot), s = Math.sin(rot); return [c * sx, s * sx, -s * sy, c * sy, x, y]; };
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function boundsOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Homografía del cuadrado unidad a 4 puntos (sup-izq, sup-der, inf-der, inf-izq). Fila mayor 3x3. */
export function homography([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const d = dx1 * dy2 - dx2 * dy1 || 1e-12, g = (dx3 * dy2 - dx2 * dy3) / d, h = (dx1 * dy3 - dx3 * dy1) / d;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

/** ¿El cuadrilátero es convexo y no está dado la vuelta sobre sí mismo? */
export function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], [cx, cy] = q[(i + 2) % 4], z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-6) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

function cr(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return .5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}
const lineAt = (v, n, u) => {
  const f = Math.min(n - 1.000001, Math.max(0, u * (n - 1))), i = f | 0, t = f - i;
  const p1 = v[i], p2 = v[i + 1], p0 = i ? v[i - 1] : 2 * p1 - p2, p3 = i + 2 < n ? v[i + 2] : 2 * p2 - p1;
  return cr(p0, p1, p2, p3, t);
};

/** Superficie Catmull-Rom que pasa por n×n puntos de control. */
export function meshPoint(pts, n, u, v) {
  const cx = [], cy = [];
  for (let r = 0; r < n; r++) {
    const row = pts.slice(r * n, r * n + n);
    cx.push(lineAt(row.map((p) => p[0]), n, u)); cy.push(lineAt(row.map((p) => p[1]), n, u));
  }
  return [lineAt(cx, n, v), lineAt(cy, n, v)];
}

export function meshGrid(pts, n, seg) {
  const out = [];
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) out.push(meshPoint(pts, n, i / seg, j / seg));
  return out;
}
