// Herramientas. Cada una define su panel y cómo responde al puntero.
import { S, active, layer, commit, revert, changed, bounds, corners, box, matrix, pin, image, touch, live, insert, makeLayer, index, refreshVector, rasterize, ownMask, bakeAdjust, mergeLayers } from './doc.js';
import { V, redraw, toDoc, toView, flash, fit } from './view.js';
import { mul, inv, apply, trs, clamp, boundsOf, homography, convex, meshPoint, meshGrid } from './geom.js';
import { canvas, cx, copy, fitScale, el } from './util.js';
import { Stroke } from './brush.js';
import { bump } from './versions.js';
import * as gl from './gl.js';
import * as sel from './selection.js';
import { preload } from './ai.js';
import { FONTS, SHAPES, loadFont } from './vector.js';
import { group, btn, chips, slider, toggle, color, note, toast, busy } from './ui.js';

export const app = { setTool: null, panel: null, addPhotos: null }; // lo completa main.js
const refresh = () => app.panel();
const local = (l, p) => apply(inv(matrix(l)), p.dx, p.dy);
const pxScale = (l) => V.s * Math.sqrt(Math.abs(l.sx * l.sy)); // píxeles de pantalla por píxel de capa
const needLayer = () => note('Ninguna capa elegida. Con dos dedos acercas la vista; toca una capa para trabajar con ella.');
const usable = (l) => { if (!l) { toast('Primero elige una capa.'); return false; } if (!l.visible) { toast('Esta capa está oculta.'); return false; } return true; };
/** Capa activa lista para editar. Si no hay ninguna, el toque solo elige la que está debajo. */
const ready = (p) => { const l = active(); if (l) return usable(l) ? l : null; const t = hit(p.dx, p.dy); if (t) { S.active = t.id; changed('active'); toast('Ahora trabajas en «' + t.name + '».'); } return null; };
const vectorToImage = (l) => { if (rasterize(l)) toast('El texto o la forma ahora es una imagen: ya no se puede reescribir.'); };

const ACC = '#e5281b';
function line(o, pts, close = true, w = 1.5) {
  o.beginPath(); pts.forEach((p, i) => (i ? o.lineTo(...p) : o.moveTo(...p))); if (close) o.closePath();
  o.lineJoin = 'round'; o.strokeStyle = 'rgba(0,0,0,.45)'; o.lineWidth = w + 2; o.stroke(); o.strokeStyle = '#fff'; o.lineWidth = w; o.stroke();
}
function knob(o, [x, y], r = 6.5, fill = '#fff') { o.beginPath(); o.arc(x, y, r, 0, 7); o.fillStyle = fill; o.shadowColor = 'rgba(0,0,0,.5)'; o.shadowBlur = 4; o.fill(); o.shadowBlur = 0; o.lineWidth = 1.5; o.strokeStyle = fill === '#fff' ? ACC : '#fff'; o.stroke(); }

// ── Mover ────────────────────────────────────────────────────────────────────
const probe = canvas(1, 1, { willReadFrequently: true });
function hit(dx, dy) {
  const g = cx(probe);
  for (let i = S.layers.length - 1; i >= 0; i--) {
    const l = S.layers[i]; if (!l.visible) continue;
    const [x, y] = apply(inv(matrix(l)), dx, dy); if (x < 0 || y < 0 || x >= l.src.width || y >= l.src.height) continue;
    const im = image(l), k = im.width / l.src.width; g.clearRect(0, 0, 1, 1); g.drawImage(im, -Math.floor(x * k), -Math.floor(y * k));
    if (g.getImageData(0, 0, 1, 1).data[3] > 16 || (l.kind === 'text' && l.id === S.active)) return l;
  }
  return null;
}
const inPoly = (q, x, y) => { let r = false; for (let i = 0, j = 3; i < 4; j = i++) { const [a, b] = q[i], [c, d] = q[j]; if ((b > y) !== (d > y) && x < ((c - a) * (y - b)) / (d - b) + a) r = !r; } return r; };

/** Los dos dedos deben caer sobre la capa (o a su alrededor, si se ve muy pequeña). */
const onLayer = (l, p) => { const q = handles(l).q, small = Math.hypot(q[0][0] - q[2][0], q[0][1] - q[2][1]) < 150; return inPoly(q, p.x, p.y) && (small || (inPoly(q, p.a.x, p.a.y) && inPoly(q, p.b.x, p.b.y))); };
let mv = null, guides = [], free = false;
const handles = (l) => {
  const q = corners(l).map((p) => toView(...p)), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const side = [mid(q[0], q[1]), mid(q[1], q[2]), mid(q[2], q[3]), mid(q[3], q[0])], c = mid(q[0], q[2]);
  const low = side.reduce((a, b) => (b[1] > a[1] ? b : a)), far = side.map((p) => p), dy = 34;
  // El tirador de giro sale del lado más bajo en pantalla, pero siempre visible.
  const dir = Math.hypot(low[0] - c[0], low[1] - c[1]) || 1; let rot = [low[0] + (low[0] - c[0]) / dir * dy, low[1] + (low[1] - c[1]) / dir * dy];
  if (rot[1] > V.h - 14 || rot[0] < 14 || rot[0] > V.w - 14) rot = [clamp(rot[0], 20, V.w - 20), Math.min(rot[1], V.h - 20)];
  return { q, side: far, rot, c, low };
};
function snapMove(l) {
  const b = box(l), t = 7 / V.s; guides = [];
  const best = (vals, targets) => { let r = null; for (const v of vals) for (const g of targets) { const d = g - v; if (Math.abs(d) < t && (!r || Math.abs(d) < Math.abs(r.d))) r = { d, g }; } return r; };
  const x = best([b.x, b.x + b.w / 2, b.x + b.w], [0, S.w / 2, S.w]), y = best([b.y, b.y + b.h / 2, b.y + b.h], [0, S.h / 2, S.h]);
  if (x) { l.x += x.d; guides.push(['x', x.g]); } if (y) { l.y += y.d; guides.push(['y', y.g]); }
}
const base = {
  down(p) {
    guides = []; const l = active();
    if (l && l.visible && !l.locked) {
      const h = handles(l), r = p.touch ? 24 : 13, near = (q) => Math.hypot(q[0] - p.x, q[1] - p.y) < r, o = { l0: { ...l }, p, b: bounds(l), l };
      if (near(h.rot)) { const c = toDoc(...h.c); mv = { ...o, kind: 'rot', c, a: Math.atan2(p.dy - c[1], p.dx - c[0]) }; return; }
      const small = Math.hypot(h.q[0][0] - h.q[2][0], h.q[0][1] - h.q[2][1]) < 70 && inPoly(h.q, p.x, p.y);
      if (!small) {
        const ci = h.q.findIndex(near); if (ci >= 0) { mv = { ...o, kind: 'corner', i: ci }; return; }
        const si = h.side.findIndex((q, i) => near(q) && Math.hypot(h.q[i][0] - h.q[(i + 1) % 4][0], h.q[i][1] - h.q[(i + 1) % 4][1]) > 56); if (si >= 0) { mv = { ...o, kind: 'side', i: si }; return; }
      }
      if (inPoly(h.q, p.x, p.y)) { mv = { ...o, kind: 'move', inside: true }; return; }
    }
    const t = hit(p.dx, p.dy);
    // La capa se elige al arrastrar o al levantar el dedo: así, dos dedos siguen acercando la vista.
    if (t && !t.locked) { mv = { l0: { ...t }, p, b: bounds(t), l: t, kind: 'move', pick: true, prev: S.active }; return; }
    mv = { kind: 'pan', p }; return 'pan';
  },
  move(p) {
    if (!mv || mv.kind === 'pan') return;
    const { l, l0, b } = mv; if (!mv.on && Math.hypot(p.x - mv.p.x, p.y - mv.p.y) < (p.touch ? 6 : 3)) return; if (!mv.on && mv.pick) { S.active = l.id; changed('active'); } mv.on = true;
    if (mv.kind === 'move') { l.x = l0.x + p.dx - mv.p.dx; l.y = l0.y + p.dy - mv.p.dy; snapMove(l); }
    if (mv.kind === 'rot') {
      let r = l0.rot + Math.atan2(p.dy - mv.c[1], p.dx - mv.c[0]) - mv.a; const q = Math.PI / 4, n = Math.round(r / q) * q; if (Math.abs(r - n) < .035) r = n;
      Object.assign(l, l0); const u = b.x + b.w / 2, v = b.y + b.h / 2, c = apply(matrix(l), u, v); l.rot = r; pin(l, u, v, ...c);
    }
    if (mv.kind === 'corner' || mv.kind === 'side') {
      Object.assign(l, l0); const m0 = matrix(l), L = [[0, 0], [1, 0], [1, 1], [0, 1]], Sd = [[.5, 0], [1, .5], [.5, 1], [0, .5]];
      const [u, v] = mv.kind === 'corner' ? L[mv.i] : Sd[mv.i], au = p.alt ? .5 : 1 - u, av = p.alt ? .5 : 1 - v;
      const A = [b.x + b.w * au, b.y + b.h * av], anchor = apply(m0, ...A), q = [b.x + b.w * u, b.y + b.h * v], off = apply(m0, ...q);
      const g = apply(inv(m0), off[0] + p.dx - mv.p.dx, off[1] + p.dy - mv.p.dy);
      let kx = Math.abs(q[0] - A[0]) > 1e-6 ? (g[0] - A[0]) / (q[0] - A[0]) : 1, ky = Math.abs(q[1] - A[1]) > 1e-6 ? (g[1] - A[1]) / (q[1] - A[1]) : 1;
      if (mv.kind === 'corner' && free === !!p.shift) { const vx = (q[0] - A[0]) * l0.sx, vy = (q[1] - A[1]) * l0.sy; kx = ky = (kx * vx * vx + ky * vy * vy) / (vx * vx + vy * vy); }
      const lo = (k, s, w) => { const m = 4 / (V.s * Math.abs(s) * w); return Math.abs(k) < m ? m * (Math.sign(k) || 1) : k; };
      if (mv.kind === 'corner') { kx = Math.max(kx, lo(0, l0.sx, b.w)); ky = Math.max(ky, lo(0, l0.sy, b.h)); }
      l.sx = l0.sx * lo(kx, l0.sx, b.w); l.sy = l0.sy * lo(ky, l0.sy, b.h); pin(l, ...A, ...anchor);
    }
  },
  up(p) {
    const m = mv; mv = null; guides = []; if (!m) return;
    if (m.on) { if (m.kind === 'corner' || m.kind === 'side') { settle(m.l); } commit(m.kind === 'move' ? 'Mover' : m.kind === 'rot' ? 'Girar' : 'Escalar'); return; }
    if (m.kind !== 'pan' && !m.inside && !m.pick) return; if (Math.hypot(p.x - m.p.x, p.y - m.p.y) > (p.touch ? 12 : 4)) return;
    // Un toque en vacío o en el fondo fijo suelta la capa elegida.
    const t = hit(p.dx, p.dy), id = t && (!t.locked || !S.active) ? t.id : null; if (id !== S.active) { S.active = id; changed('active'); }
  },
  cancel() { if (mv?.on) { Object.assign(mv.l, mv.l0); if (mv.pick) { S.active = mv.prev; changed('active'); } } mv = null; guides = []; },
  pinchStart(p) { const l = active(); if (!l || l.locked || !l.visible || !onLayer(l, p)) return false; mv = { l, l0: { ...l }, b: bounds(l), c: [p.dx, p.dy] }; return true; },
  pinch(k, r, dx, dy) {
    const { l, l0, c } = mv; Object.assign(l, l0); const q = apply(inv(matrix(l)), ...c), n = Math.round((l0.rot + r) / (Math.PI / 2)) * Math.PI / 2;
    l.sx *= k; l.sy *= k; l.rot = Math.abs(l0.rot + r - n) < .05 ? n : l0.rot + r; pin(l, ...q, c[0] + dx, c[1] + dy);
  },
  pinchEnd() { if (mv) { settle(mv.l); mv = null; commit('Transformar'); } },
  overlay(o) {
    for (const [a, g] of guides) { const [x, y] = toView(g, g); o.beginPath(); if (a === 'x') { o.moveTo(x, 0); o.lineTo(x, V.h); } else { o.moveTo(0, y); o.lineTo(V.w, y); } o.strokeStyle = ACC; o.lineWidth = 1; o.stroke(); }
    const l = active(); if (!l || !l.visible) return; const h = handles(l);
    if (l.locked) { o.setLineDash([5, 5]); line(o, h.q, true, 1); o.setLineDash([]); return; }
    line(o, h.q); if (mv?.on && mv.kind === 'move') return;
    line(o, [h.low, h.rot], false, 1); const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]); h.side.forEach((p, i) => { if (len(h.q[i], h.q[(i + 1) % 4]) > 56) knob(o, p, 4); }); h.q.forEach((p) => knob(o, p, 7)); knob(o, h.rot, 8, ACC);
  },
  dbl() { const l = active(); if (l?.kind === 'text') app.setTool('text'); },
};
/** Tras escalar texto o formas se redibujan nítidos, sin moverse. */
function settle(l) { if (!l.data) return; const c = apply(matrix(l), l.src.width / 2, l.src.height / 2); refreshVector(l); l.x = c[0]; l.y = c[1]; }

export function transformBy(l, f, label) { const b = bounds(l), u = b.x + b.w / 2, v = b.y + b.h / 2, c = apply(matrix(l), u, v); f(l); pin(l, u, v, ...c); settle(l); commit(label); }
function place(l, mode) {
  const b0 = box(l);
  if (mode !== 'center') { const k = (mode === 'fit' ? Math.min : Math.max)(S.w / b0.w, S.h / b0.h); l.sx *= k; l.sy *= k; }
  const b = box(l); l.x += S.w / 2 - (b.x + b.w / 2); l.y += S.h / 2 - (b.y + b.h / 2); settle(l); commit('Colocar');
}
export function duplicate(l) { const n = insert({ ...makeLayer({}), ...l, id: makeLayer({}).id, name: l.name.replace(/ copia$/, '') + ' copia', locked: false, x: l.x + S.w * .03, y: l.y + S.h * .03, adj: l.adj && { ...l.adj }, shadow: l.shadow && { ...l.shadow }, glow: l.glow && { ...l.glow }, line: l.line && { ...l.line }, data: l.data && { ...l.data } }, index(l) + 1); if (n.src && !n.data) { n.src = copy(l.src); } if (l.mask) n.mask = copy(l.mask); commit('Duplicar'); return n; }
export function remove(l) { const i = index(l); S.layers.splice(i, 1); if (S.layers[0]) S.layers[0].clip = false; S.active = (S.layers[i - 1] || S.layers[i])?.id || null; S.sel = null; commit('Eliminar capa'); toast('Capa eliminada.', ['Deshacer', app.undo]); }
export function reorder(l, d) { const i = index(l), j = clamp(i + d, 0, S.layers.length - 1); if (i === j) return; S.layers.splice(i, 1); S.layers.splice(j, 0, l); S.layers[0].clip = false; commit('Ordenar capas'); }
export function mergeDown(l) { const i = index(l); if (i < 1) return; const low = S.layers[i - 1], m = mergeLayers([low, l], low.name); m.locked = low.locked; S.layers.splice(i - 1, 2, m); S.active = m.id; S.sel = null; commit('Combinar capas'); }

const deg = (r) => { let d = (r * 180 / Math.PI) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };
function movePanel() {
  const l = active(); if (!l) return [needLayer()];
  const b = (t, ic, f, o) => btn(t, ic, f, { disabled: l.locked, ...o });
  const release = btn('Soltar capa', 'x', () => { S.active = null; changed('active'); }, { title: 'Dejar de editar esta capa (Esc)' });
  if (l.locked) return [group(btn('Desbloquear', 'lock-open', () => { l.locked = false; commit('Desbloquear'); }, { class: 'main' }), btn('Duplicar', 'copy', () => duplicate(l))), note('Esta capa está fija para que no se mueva sin querer. Puedes recortarla, borrarla o deformarla igual.'), release];
  return [
    group(b('Llenar', 'expand', () => place(l, 'fill')), b('Encajar', 'scan', () => place(l, 'fit')), b('Centrar', 'align-horizontal-justify-center', () => place(l, 'center')),
      b('Voltear', 'flip-vertical-2', () => transformBy(l, () => { l.sx *= -1; l.rot *= -1; }, 'Voltear'), { title: 'Voltear en horizontal' }), b('Voltear en vertical', 'flip-horizontal-2', () => transformBy(l, () => { l.sy *= -1; l.rot *= -1; }, 'Voltear'), { only: true }),
      b('Girar 90°', 'rotate-cw', () => transformBy(l, () => { l.rot += Math.PI / 2; }, 'Girar'), { only: true }),
      b('Subir', 'arrow-up', () => reorder(l, 1), { only: true, title: 'Traer adelante' }), b('Bajar', 'arrow-down', () => reorder(l, -1), { only: true, title: 'Enviar atrás' }),
      b('Duplicar', 'copy', () => duplicate(l)), b('Eliminar', 'trash-2', () => remove(l))),
    slider('Ángulo', { min: -180, max: 180, step: .1, value: deg(l.rot), def: 0, fmt: (v) => v.toFixed(1).replace('.', ',') + '°', input: (v) => { const bb = bounds(l), u = bb.x + bb.w / 2, w = bb.y + bb.h / 2, c = apply(matrix(l), u, w); l.rot = v * Math.PI / 180; pin(l, u, w, ...c); redraw(); }, change: () => commit('Girar') }),
    opacity(l), toggle('Estirar libremente desde las esquinas', free, (v) => { free = v; }), release,
  ];
}
const opacity = (l) => slider('Opacidad', { value: l.opacity * 100, def: 100, fmt: (v) => Math.round(v) + ' %', input: (v) => { l.opacity = v / 100; redraw(); }, change: () => commit('Opacidad') });

// ── Selección (Recortar y Quitar objetos) ────────────────────────────────────
const cut = { mode: 'object', sub: false, feather: 0, tol: 32, near: true, size: 44, look: false };
const rm = { mode: 'brush', sub: false, feather: 0, tol: 32, near: true, size: 44 };
const HINT = {
  object: 'Toca lo que quieras seleccionar. Puedes tocar varias cosas.', lasso: 'Rodea la zona con el dedo o el ratón.', rect: 'Arrastra para marcar un rectángulo.', ellipse: 'Arrastra para marcar una elipse.',
  wand: 'Toca un color para seleccionar esa zona.', brush: 'Pinta encima de la zona.',
};
/** Recuadro de la capa, en coordenadas del documento, para repintar solo esa parte. */
const area = (l, r, k = 1) => (l.shadow || l.glow || l.line ? 'all' : boundsOf([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => apply(matrix(l), x * k, y * k))));
function selectionTool(cfg, items, actions) {
  let d = null, stroke = null, pend = false;
    return {
    lite: true, brush: () => (cfg.mode === 'brush' ? cfg.size : 0),
    enter() { if (cfg.mode === 'object') preload('object'); },
    leave() { cfg.look = false; V.over = null; sel.dropPreview(); },
    frame() {
      const l = active(); let r = null; if (stroke && pend) { pend = false; r = stroke.flush(); if (r) sel.mark(stroke.sel, r); }
      V.over = cfg.look && l?.visible ? sel.preview(l) : null; return r && cfg.look && l ? area(l, r, 1 / stroke.k) : null;
    },
    async person() { const l = active(); if (!usable(l)) return; await busy('Buscando personas…', async () => { if (!await sel.person(l, cfg.sub, cfg.feather)) toast('No se encontró ninguna persona en esta capa.'); }); },
    down(p) {
      const l = ready(p); if (!l) return; const q = local(l, p);
      if (cfg.mode === 'brush') {
        const s = sel.current(l) || sel.draft(l); S.sel = s; const k = s.c.width / l.src.width;
        stroke = new Stroke({ target: s.c, op: cfg.sub ? 'erase' : 'paint', size: cfg.size / pxScale(l) * k, hard: 1 - cfg.feather / 30 }); stroke.k = k; stroke.sel = s; stroke.add(q[0] * k, q[1] * k); pend = true; return;
      }
      d = { l, a: q, pts: [q], p };
    },
    move(p, all) {
      if (stroke) { const l = active(), k = stroke.k; for (const e of all) { const q = local(l, e); stroke.add(q[0] * k, q[1] * k); } pend = true; return; }
      if (!d) return; d.now = p; for (const e of all) { const q = local(d.l, e), z = d.pts[d.pts.length - 1]; if (Math.hypot(q[0] - z[0], q[1] - z[1]) * pxScale(d.l) > 1.5) d.pts.push(q); }
    },
    async up(p) {
      if (stroke) { const r = stroke.finish(); if (r) sel.mark(stroke.sel, r); const s = stroke; stroke = null; commit('Selección', s.patches()); return; }
      if (!d) return; const { l, a, pts, p: p0 } = d; d = null; const b = local(l, p), moved = Math.hypot(p.x - p0.x, p.y - p0.y);
      const inside = b[0] >= 0 && b[1] >= 0 && b[0] < l.src.width && b[1] < l.src.height;
      if (moved < 6 && sel.current(l) && !inside && !hit(p.dx, p.dy)) { sel.clear(); toast('Selección soltada.', ['Deshacer', app.undo]); return; }
      if (cfg.mode === 'object' || cfg.mode === 'wand') {
        if (!inside) { const t = hit(p.dx, p.dy); if (t) { S.active = t.id; changed('active'); toast('Ahora trabajas en «' + t.name + '».'); } return; }
        if (cfg.mode === 'wand') sel.wand(l, ...b, cfg.tol, cfg.near, cfg.sub, cfg.feather); else await busy('Buscando el objeto…', () => sel.object(l, ...b, cfg.sub, cfg.feather));
      } else if (moved > 5 || pts.length > 6) {
        if (cfg.mode === 'lasso') sel.add(l, (g) => { g.beginPath(); pts.forEach((q) => g.lineTo(...q)); g.closePath(); g.fill(); }, cfg.sub, cfg.feather);
        else { // en ejes de pantalla, aunque la capa esté girada
          const A = p0, B = p, m = inv(matrix(l)), P = (x, y) => apply(m, ...toDoc(x, y)), n = cfg.mode === 'rect' ? null : 72, q = [];
          if (n) for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI; q.push(P((A.x + B.x) / 2 + Math.cos(t) * (B.x - A.x) / 2, (A.y + B.y) / 2 + Math.sin(t) * (B.y - A.y) / 2)); } else q.push(P(A.x, A.y), P(B.x, A.y), P(B.x, B.y), P(A.x, B.y));
          sel.add(l, (g) => { g.beginPath(); q.forEach((z) => g.lineTo(...z)); g.closePath(); g.fill(); }, cfg.sub, cfg.feather);
        }
      }
    },
    cancel() { if (stroke) { stroke.cancel(); bump(stroke.target); stroke = null; revert(); } d = null; },
    overlay(o) {
      const l = active(); if (!l) return; if (l.visible && !cfg.look) sel.overlay(o, V, l);
      o.setLineDash([5, 5]); line(o, corners(l).map((p) => toView(...p)), true, 1); o.setLineDash([]);
      if (d?.now) {
        const A = d.p, B = d.now;
        if (cfg.mode === 'lasso') line(o, d.pts.map((q) => toView(...apply(matrix(l), ...q))), false);
        if (cfg.mode === 'rect') line(o, [[A.x, A.y], [B.x, A.y], [B.x, B.y], [A.x, B.y]]);
        if (cfg.mode === 'ellipse') { const q = []; for (let i = 0; i < 48; i++) { const t = i / 48 * 2 * Math.PI; q.push([(A.x + B.x) / 2 + Math.cos(t) * (B.x - A.x) / 2, (A.y + B.y) / 2 + Math.sin(t) * (B.y - A.y) / 2]); } line(o, q); }
      }
    },
    panel() {
      const l = active(); if (!l) return [needLayer()]; const empty = sel.isEmpty(l), t = this;
      return [
        chips(items, cfg.mode, (m) => { if (m === 'person') { t.person(); return; } cfg.mode = m; if (m === 'object') preload('object'); refresh(); redraw(); }, 'Forma de seleccionar'),
        note(empty ? HINT[cfg.mode] : cfg.look ? 'Así quedaría al conservar. Puedes seguir seleccionando.' : 'En rojo, lo seleccionado. ' + (cfg.sub ? 'Ahora estás quitando zonas.' : 'Puedes seguir sumando zonas.')),
        actions(l, empty),
        group(chips([[false, 'Sumar', 'plus'], [true, 'Restar', 'minus']], cfg.sub, (v) => { cfg.sub = v; refresh(); }, 'Sumar o restar'), btn('Invertir', 'blend', () => sel.invert(l)), btn('Limpiar', 'x', sel.clear, { disabled: empty })),
        cfg.mode === 'brush' ? sizeSlider(cfg) : null,
        cfg.mode === 'wand' ? slider('Tolerancia', { min: 2, max: 120, value: cfg.tol, input: (v) => { cfg.tol = v; } }) : null,
        cfg.mode === 'wand' ? toggle('Solo la zona unida', cfg.near, (v) => { cfg.near = v; }) : null,
        cfg === cut ? slider('Borde suave', { min: 0, max: 30, step: .5, value: cfg.feather, fmt: (v) => (v ? v.toFixed(1).replace('.', ',') : 'Nítido'), input: (v) => { cfg.feather = v; } }) : null,
        cfg === cut ? note('Vale para lo próximo que selecciones. Lo ya marcado no cambia.') : null,
      ];
    },
  };
}
const sizeSlider = (cfg, label = 'Tamaño') => slider(label, { min: 1, max: 240, value: cfg.size, fmt: (v) => Math.round(v), input: (v) => { cfg.size = v; flash(v); } });

const cutTool = selectionTool(cut,
  [['object', 'Objeto', 'mouse-pointer-click'], ['person', 'Persona', 'user-round'], ['lasso', 'Lazo', 'lasso'], ['brush', 'Pincel', 'brush'], ['rect', 'Rectángulo', 'square-dashed'], ['ellipse', 'Elipse', 'circle-dashed'], ['wand', 'Color', 'wand-sparkles']],
  (l, empty) => group(
    btn('Conservar', 'check', () => { vectorToImage(l); sel.keepSel(l); toast('Fondo quitado. Con Borrador › Restaurar puedes recuperar zonas.'); }, { class: 'main', disabled: empty, title: 'Deja solo lo seleccionado' }),
    btn(cut.look ? 'Ver selección' : 'Ver resultado', cut.look ? 'eye-off' : 'eye', () => { cut.look = !cut.look; refresh(); redraw(); }, { disabled: empty, pressed: cut.look && !empty, title: 'Muestra cómo queda sobre las capas de detrás' }),
    btn('Borrar', 'trash-2', () => { vectorToImage(l); sel.eraseSel(l); }, { disabled: empty, title: 'Borra lo seleccionado' }),
    btn('Separar', 'layers', () => { if (sel.lift(l, true)) app.setTool('move'); }, { disabled: empty, title: 'Mueve lo seleccionado a una capa nueva' }),
    btn('Copiar a capa', 'copy', () => { if (sel.lift(l, false)) app.setTool('move'); }, { disabled: empty })));

let again = null;
async function heal(l, seed) {
  if (sel.isEmpty(l)) return;
  await busy('Rellenando…', async (say) => {
    vectorToImage(l); bakeAdjust(l);
    const im = image(l), W = im.width, H = im.height, s = sel.current(l).c, t = copy(s, Math.min(512, s.width), Math.min(512, s.height));
    const a = cx(t).getImageData(0, 0, t.width, t.height).data; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) if (a[(y * t.width + x) * 4 + 3] > 20) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const fx = W / t.width, fy = H / t.height; x0 *= fx; x1 = (x1 + 1) * fx; y0 *= fy; y1 = (y1 + 1) * fy;
    const m = Math.max(x1 - x0, y1 - y0) * .9 + Math.max(W, H) * .03 + 24, X = Math.max(0, Math.floor(x0 - m)), Y = Math.max(0, Math.floor(y0 - m)), w = Math.min(W, Math.ceil(x1 + m)) - X, h = Math.min(H, Math.ceil(y1 + m)) - Y;
    const k = Math.min(1, Math.sqrt(1.8e6 / (w * h)), Math.sqrt(3.5e5 / ((x1 - x0) * (y1 - y0)))), rw = Math.max(8, Math.round(w * k)), rh = Math.max(8, Math.round(h * k));
    const crop = canvas(rw, rh, { willReadFrequently: true }), g = cx(crop); g.imageSmoothingQuality = 'high'; g.drawImage(im, X, Y, w, h, 0, 0, rw, rh); const px = g.getImageData(0, 0, rw, rh);
    const mc = canvas(rw, rh, { willReadFrequently: true }), mg = cx(mc), grow = Math.max(1.5, Math.max(rw, rh) * .006);
    const sk = s.width / W; for (let i = 0; i < 12; i++) mg.drawImage(s, X * sk, Y * sk, w * sk, h * sk, Math.cos(i / 6 * Math.PI) * grow, Math.sin(i / 6 * Math.PI) * grow, rw, rh);
    const md = mg.getImageData(0, 0, rw, rh), hole = new Uint8Array(rw * rh); for (let i = 0; i < hole.length; i++) hole[i] = md.data[i * 4 + 3] > 40 ? 1 : 0;
    const out = await new Promise((ok, no) => { const wk = new Worker(new URL('./inpaint.worker.js', import.meta.url), { type: 'module' }); wk.onmessage = ({ data }) => { if (data.done) { wk.terminate(); ok(data.rgba); } else say('Rellenando… ' + Math.round(data.progress * 100) + ' %'); }; wk.onerror = (e) => { wk.terminate(); no(e); }; wk.postMessage({ rgba: px.data, w: rw, h: rh, hole, seed }); });
    if (!out) { toast('No hay suficiente imagen alrededor para rellenar. Marca una zona más pequeña.'); return; }
    const res = canvas(rw, rh), rg = cx(res); rg.putImageData(new ImageData(out, rw, rh), 0, 0);
    const id = mg.createImageData(rw, rh); for (let i = 0; i < hole.length; i++) id.data[i * 4 + 3] = hole[i] * 255; mg.putImageData(id, 0, 0);
    const soft = gl.adjust(mc, { blur: 1.2 / Math.max(rw, rh) }); rg.globalCompositeOperation = 'destination-in'; rg.drawImage(soft, 0, 0);
    const n = copy(l.src), ng = cx(n); ng.imageSmoothingQuality = 'high'; ng.drawImage(res, 0, 0, rw, rh, X, Y, w, h);
    const keep = S.sel; l.src = n; S.sel = null; commit('Quitar objeto'); again = { id: l.id, src: n, sel: keep }; gl.freeTextures();
  });
}
const removeTool = selectionTool(rm, [['brush', 'Pincel', 'brush'], ['object', 'Objeto', 'mouse-pointer-click'], ['lasso', 'Lazo', 'lasso']], (l, empty) => group(
  btn('Quitar y rellenar', 'sparkles', () => heal(l, 1234567), { class: 'main', disabled: empty }),
  empty && again && again.id === l.id && again.src === l.src ? btn('Probar otro relleno', 'rotate-ccw', () => { const s = again.sel; app.undo(); S.sel = s; heal(layer(l.id), (Math.random() * 1e9) | 0); }) : null));

// ── Borrador, pincel y clonar ────────────────────────────────────────────────
const er = { size: 60, hard: .7, alpha: 1, mode: 'erase', soft: 20 }, br = { size: 18, hard: 1, alpha: 1, color: '#e5281b', where: 'new' }, cl = { size: 60, hard: .5, alpha: 1, from: null };
const strokeTool = (cfg, begin, label, panel, extra = {}) => {
  let st = null, l = null;
  return {
    lite: true, brush: () => cfg.size,
    down(p) { l = active(); const r = begin(p, l); if (!r) return; l = r.l; const q = local(l, p); st = new Stroke({ size: Math.max(.5, cfg.size / pxScale(l)), hard: cfg.hard, alpha: cfg.alpha, ...r.stroke(q) }); st.add(...q); this.pend = true; },
    move(p, all) { if (!st) return; for (const e of all) st.add(...local(l, e)); this.pend = true; },
    frame() { if (st && this.pend) { this.pend = false; const r = st.flush(); if (r) { touch(l, st.target, r); return area(l, r); } } return null; },
    up() { if (!st) return; const r = st.finish(); if (r) touch(l, st.target, r); const s = st; st = null; commit(label(), s.patches()); },
    cancel() { if (st) { st.cancel(); bump(st.target); st = null; revert(); } },
    panel, overlay(o) { const a = active(); if (a) { o.setLineDash([5, 5]); line(o, corners(a, { x: 0, y: 0, w: a.src.width, h: a.src.height }).map((p) => toView(...p)), true, 1); o.setLineDash([]); } extra.overlay?.(o); }, ...extra.props,
  };
};
const edge = (cfg) => [sizeSlider(cfg), slider('Dureza', { value: cfg.hard * 100, fmt: (v) => Math.round(v) + ' %', input: (v) => { cfg.hard = v / 100; } }), slider('Opacidad', { min: 1, value: cfg.alpha * 100, fmt: (v) => Math.round(v) + ' %', input: (v) => { cfg.alpha = v / 100; } })];

const eraser = strokeTool(er, (p, l) => {
  if (!ready(p)) return null; vectorToImage(l);
  if (er.mode === 'soften') { // el borde se funde con una copia suavizada, solo bajo la pincelada
    const m = ownMask(l), v = copy(m), g = cx(v); g.globalCompositeOperation = 'destination-in'; g.drawImage(l.src, 0, 0); const from = gl.adjust(v, { blur: er.soft * .0006 }, v.width, v.height, true);
    return { l, stroke: () => ({ target: m, op: 'replace', from }) };
  }
  if (l.kind === 'draw' && er.mode === 'erase') return { l, stroke: () => ({ target: l.src, op: 'erase' }) };
  return { l, stroke: () => ({ target: ownMask(l), op: er.mode === 'erase' ? 'erase' : 'paint' }) };
}, () => ({ erase: 'Borrar', restore: 'Restaurar', soften: 'Suavizar borde' }[er.mode]), () => {
  const l = active(); if (!l) return [needLayer()];
  return [chips([['erase', 'Borrar', 'eraser'], ['restore', 'Restaurar', 'undo-2'], ['soften', 'Suavizar borde', 'blend']], er.mode, (v) => { er.mode = v; refresh(); }, 'Modo'),
    note(er.mode === 'soften' ? 'Pasa por el borde que quieras difuminar. El resto se queda como está.' : l.kind === 'draw' && er.mode === 'restore' ? 'Los dibujos se recuperan con Deshacer.' : er.mode === 'erase' ? 'Borras solo en «' + l.name + '». Nada se pierde: puedes restaurarlo.' : 'Pinta donde quieras recuperar la imagen original.'), er.mode === 'soften' ? slider('Suavidad', { min: 1, value: er.soft, input: (v) => { er.soft = v; } }) : null, ...edge(er)];
});

const pencil = strokeTool(br, (p, l) => {
  if (br.where === 'new' && l?.kind !== 'draw') { const k = fitScale(S.w, S.h); l = insert(makeLayer({ name: 'Dibujo', kind: 'draw', src: canvas(S.w * k, S.h * k), sx: 1 / k, sy: 1 / k })); changed('layers'); }
  if (!usable(l)) return null; vectorToImage(l); bakeAdjust(l);
  return { l, stroke: () => ({ target: l.src, color: br.color }) };
}, () => 'Pintar', () => [color('Color', br.color, (c) => { br.color = c; refresh(); }), ...edge(br), chips([['new', 'En su propia capa'], ['here', 'Sobre la capa elegida']], br.where, (v) => { br.where = v; refresh(); }, 'Dónde pintar')]);

let mark = null;
const clone = strokeTool(cl, (p, l) => {
  if (!ready(p)) return null; const q = local(l, p);
  if (!cl.from || cl.from.id !== l.id || cl.pick || p.alt) { cl.from = { id: l.id, x: q[0], y: q[1], off: null }; cl.pick = false; toast('Origen marcado. Ahora pinta donde quieras copiarlo.'); refresh(); return null; }
  vectorToImage(l); bakeAdjust(l); const f = cl.from; f.off ??= [q[0] - f.x, q[1] - f.y]; const from = copy(l.src);
  return { l, stroke: () => ({ target: l.src, op: 'clone', from, dx: f.off[0], dy: f.off[1] }) };
}, () => 'Clonar', () => { if (!active()) return [needLayer()]; const ok = cl.from?.id === S.active && !cl.pick; return [group(btn('Marcar origen', 'mouse-pointer-click', () => { cl.pick = true; refresh(); redraw(); }, { pressed: !ok })), note(ok ? 'Pinta y se copiará la zona marcada con la cruz.' : 'Toca el punto de la imagen que quieres copiar.'), ...edge(cl)]; }, {
  props: { hover(p) { mark = p; } },
  overlay(o) {
    const l = active(), f = cl.from; if (!l || !f || f.id !== l.id || cl.pick) return; let q = [f.x, f.y];
    if (f.off && mark) { const m = local(l, mark); q = [m[0] - f.off[0], m[1] - f.off[1]]; }
    const [x, y] = toView(...apply(matrix(l), ...q)); line(o, [[x - 9, y], [x + 9, y]], false); line(o, [[x, y - 9], [x, y + 9]], false);
  },
});
{ const mvv = clone.move; clone.move = function (p, a) { mark = p; mvv.call(this, p, a); }; const dn = clone.down; clone.down = function (p) { mark = p; dn.call(this, p); }; }

// ── Deformar ─────────────────────────────────────────────────────────────────
const df = { mode: 'persp', brush: 'push', size: 110, force: 50, bend: 0, bulge: 0 };
let D = null;
const LIQ = [['push', 'Empujar', 'move'], ['grow', 'Inflar', 'maximize-2'], ['shrink', 'Encoger', 'minimize-2'], ['cw', 'Girar', 'rotate-cw'], ['undo', 'Restaurar', 'undo-2']];
function region(l, margin) {
  const b = bounds(l), W = l.src.width, H = l.src.height, full = !margin || (b.w > W * .985 && b.h > H * .985 && !l.mask && l.kind === 'image'), t = Math.max(W, H) / 300;
  if (full && !l.mask && l.kind === 'image' && b.w > W * .985 && b.h > H * .985) return { x: 0, y: 0, w: W, h: H };
  const p = t + (margin ? Math.max(b.w, b.h) * .12 : 0), x = Math.floor(b.x - p), y = Math.floor(b.y - p); return { x, y, w: Math.ceil(b.x + b.w + p) - x, h: Math.ceil(b.y + b.h + p) - y };
}
const cropTo = (c, r) => { if (!r.x && !r.y && r.w === c.width && r.h === c.height) return c; const o = canvas(r.w, r.h); cx(o).drawImage(c, -r.x, -r.y); return o; };
const meshPts = (r, bend, bulge) => {
  const q = [], n = 4;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = i / 3, v = j / 3, a = 2 * u - 1, b = 2 * v - 1, k = 1 + bulge * .55 * (1 - (a * a + b * b) / 2); q.push([r.x + r.w / 2 + a * r.w / 2 * k, r.y + r.h / 2 + b * r.h / 2 * k - bend * r.w * .3 * (1 - a * a - .5)]); }
  return q;
};
function startDeform() {
  const l = active(); D = null; V.over = null; if (!l || !l.visible) return;
  const r = region(l, df.mode === 'liq'), im = image(l), ik = im.width / l.src.width, k = Math.min(1, 1500 / Math.max(r.w, r.h)), pv = canvas(r.w * k, r.h * k), g = cx(pv);
  g.imageSmoothingQuality = 'high'; g.setTransform(pv.width / r.w, 0, 0, pv.height / r.h, 0, 0); g.drawImage(im, -r.x, -r.y, im.width / ik, im.height / ik);
  D = { id: l.id, r, pv, k, dirty: false };
  if (df.mode === 'persp') D.quad = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
  if (df.mode === 'mesh') { df.bend = df.bulge = 0; D.pts = meshPts(r, 0, 0); }
  if (df.mode === 'liq') { const s = 256 / Math.max(r.w, r.h), w = Math.max(8, Math.round(r.w * s)), h = Math.max(8, Math.round(r.h * s)); D.f = { w, h, data: new Float32Array(w * h * 2) }; }
}
function shapeOf(k, src) { // resultado de la deformación, con k píxeles por píxel de capa
  const { r } = D;
  if (D.f) return { c: gl.warpField(src, D.f, r.w * k, r.h * k), x: r.x, y: r.y, w: r.w, h: r.h };
  const seg = 48, pts = D.quad || (D.grid ??= meshGrid(D.pts, 4, seg)), b = boundsOf(pts), m = pts.map(([x, y]) => [(x - b.x) * k, (y - b.y) * k]), w = Math.max(1, b.w * k), h = Math.max(1, b.h * k);
  return { c: D.quad ? gl.warpPerspective(src, homography(m), w, h) : gl.warpMesh(src, m, seg, w, h), ...b };
}
function previewDeform() { const l = layer(D.id); const o = shapeOf(Math.min(D.k, 2000 / Math.max(D.r.w, D.r.h)), D.pv); V.over = { id: l.id, ...o }; }
function applyDeform() {
  if (!D) return; const d = D, l = layer(d.id);
  if (!d.dirty || !l) { D = null; V.over = null; return; }
  vectorToImage(l);
  const b = d.f ? d.r : boundsOf(d.quad || (d.grid ??= meshGrid(d.pts, 4, 48))), k = fitScale(b.w, b.h) * Math.min(1, gl.maxTexture() / Math.max(d.r.w, d.r.h));
  const pre = (c) => { const t = cropTo(c, d.r), q = Math.min(1, gl.maxTexture() / Math.max(t.width, t.height)); return q < 1 ? copy(t, t.width * q, t.height * q) : t; };
  const at = apply(matrix(l), b.x, b.y), mask = l.mask && copy(l.mask, l.src.width, l.src.height), src = shapeOf(k, pre(l.src)).c;
  l.mask = mask ? shapeOf(k, pre(mask)).c : null; l.src = src; const kx = src.width / b.w, ky = src.height / b.h; l.sx /= kx; l.sy /= ky; if (l.kind === 'draw') l.kind = 'image';
  pin(l, 0, 0, ...at); S.sel = null; D = null; V.over = null; gl.freeTextures(); commit('Deformar');
}
function liquify(a, b) {
  const { f, r } = D, l = layer(D.id), rad = df.size / 2 / pxScale(l) / r.w * f.w, sx = f.w / r.w, sy = f.h / r.h, s = df.force / 100, old = f.data, X = (b[0] - r.x) * sx - .5, Y = (b[1] - r.y) * sy - .5;
  const vx = (b[0] - a[0]) * sx, vy = (b[1] - a[1]) * sy, W = f.w, H = f.h;
  const x0 = Math.max(0, Math.floor(X - rad)), x1 = Math.min(W - 1, Math.ceil(X + rad)), y0 = Math.max(0, Math.floor(Y - rad)), y1 = Math.min(H - 1, Math.ceil(Y + rad)); if (x1 < x0 || y1 < y0) return;
  const bw = x1 - x0 + 1, res = new Float32Array(bw * (y1 - y0 + 1) * 2);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = (y * W + x) * 2, o = ((y - y0) * bw + x - x0) * 2, dx = x - X, dy = y - Y, q = 1 - (dx * dx + dy * dy) / (rad * rad); if (q <= 0) { res[o] = old[i]; res[o + 1] = old[i + 1]; continue; }
    const w = q * q; let px = x, py = y;
    if (df.brush === 'undo') { const k = 1 - w * s * .35; res[o] = old[i] * k; res[o + 1] = old[i + 1] * k; continue; }
    if (df.brush === 'push') { px -= vx * w * (.4 + .6 * s); py -= vy * w * (.4 + .6 * s); }
    if (df.brush === 'grow' || df.brush === 'shrink') { const k = 1 + (df.brush === 'grow' ? -1 : 1) * w * s * .12; px = X + dx * k; py = Y + dy * k; }
    if (df.brush === 'cw') { const t = -w * s * .14, c = Math.cos(t), n = Math.sin(t); px = X + dx * c - dy * n; py = Y + dx * n + dy * c; }
    const qx = clamp(px, 0, W - 1.001), qy = clamp(py, 0, H - 1.001), ix = qx | 0, iy = qy | 0, tx = qx - ix, ty = qy - iy, j = (iy * W + ix) * 2, S4 = (c) => (old[j + c] * (1 - tx) + old[j + 2 + c] * tx) * (1 - ty) + (old[j + W * 2 + c] * (1 - tx) + old[j + W * 2 + 2 + c] * tx) * ty;
    res[o] = S4(0) + (px - x) / W; res[o + 1] = S4(1) + (py - y) / H;
  }
  for (let y = y0; y <= y1; y++) old.set(res.subarray((y - y0) * bw * 2, (y - y0 + 1) * bw * 2), (y * W + x0) * 2);
  D.dirty = true; D.redo = true;
}
let dg = null, hold = 0;
const deform = {
  brush: () => (df.mode === 'liq' && D ? df.size : 0),
  enter() { startDeform(); }, leave() { this.cancel(); applyDeform(); gl.freeTextures(); },
  pending: () => !!D?.dirty, discard() { D = null; V.over = null; },
  sync() { const l = active(); if (D && (S.active !== D.id || !l?.visible)) { const id = S.active; applyDeform(); if (layer(id)) S.active = id; } if (!D) startDeform(); },
  down(p) {
    const l = ready(p); if (!l) return; if (!D) startDeform(); if (!D) return;
    if (D.f) { const q = local(l, p); dg = { liq: true, q, now: q }; D.undo = D.f.data.slice(); if (df.brush !== 'push') { liquify(q, q); clearInterval(hold); hold = setInterval(() => { if (dg) { liquify(dg.now, dg.now); redraw(); } }, 33); } return; }
    const P = D.quad || D.pts, v = P.map((q) => toView(...apply(matrix(l), ...q))), r = p.touch ? 34 : 18; let bi = -1, bd = r;
    v.forEach((q, i) => { const d = Math.hypot(q[0] - p.x, q[1] - p.y); if (d < bd) { bd = d; bi = i; } }); if (bi < 0) return 'pan';
    const q = local(l, p); dg = { i: bi, off: [P[bi][0] - q[0], P[bi][1] - q[1]], from: [...P[bi]] };
  },
  move(p, all) {
    if (!dg) return; const l = active();
    if (dg.liq) { for (const e of all) { const q = local(l, e); if (df.brush === 'push') { const n = Math.max(1, Math.ceil(Math.hypot(q[0] - dg.q[0], q[1] - dg.q[1]) * pxScale(l) / Math.max(3, df.size * .15))); for (let i = 1; i <= n; i++) { const a = dg.q, t0 = (i - 1) / n, t1 = i / n; liquify([a[0] + (q[0] - a[0]) * t0, a[1] + (q[1] - a[1]) * t0], [a[0] + (q[0] - a[0]) * t1, a[1] + (q[1] - a[1]) * t1]); } } dg.q = dg.now = q; } return; }
    const q = local(l, p), n = [q[0] + dg.off[0], q[1] + dg.off[1]], P = D.quad || D.pts, was = P[dg.i]; P[dg.i] = n;
    if (D.quad && !convex(D.quad)) { P[dg.i] = was; return; } D.grid = null; D.dirty = D.redo = true;
  },
  up() { clearInterval(hold); if (dg) { dg = null; refresh(); } },
  cancel() { clearInterval(hold); if (dg && D) { if (dg.liq) D.f.data = D.undo; else (D.quad || D.pts)[dg.i] = dg.from; D.grid = null; D.redo = true; } dg = null; },
  frame() { if (D?.redo) { D.redo = false; if (D.dirty) previewDeform(); } },
  overlay(o) {
    if (!D) return; const l = layer(D.id); if (!l) return; const m = matrix(l), T = (q) => toView(...apply(m, ...q));
    if (D.quad) { const v = D.quad.map(T); line(o, v); v.forEach((q) => knob(o, q, 9)); }
    if (D.pts) {
      for (let j = 0; j < 4; j++) for (const h of [0, 1]) { const q = []; for (let i = 0; i <= 18; i++) q.push(T(h ? meshPoint(D.pts, 4, i / 18, j / 3) : meshPoint(D.pts, 4, j / 3, i / 18))); line(o, q, false, 1); }
      D.pts.forEach((q) => knob(o, T(q), 6.5));
    }
  },
  panel() {
    const l = active(); if (!l) return [needLayer()];
    const pre = (k, label) => slider(label, { min: -100, value: df[k] * 100, def: 0, input: (v) => { df[k] = v / 100; if (!D) startDeform(); D.pts = meshPts(D.r, df.bend, df.bulge); D.grid = null; D.dirty = D.redo = true; redraw(); }, change: refresh });
    return [
      chips([['persp', 'Perspectiva', 'move-diagonal'], ['mesh', 'Malla', 'grid-3x3'], ['liq', 'Licuar', 'waves']], df.mode, (v) => { applyDeform(); df.mode = v; startDeform(); refresh(); redraw(); }, 'Tipo de deformación'),
      note({ persp: 'Arrastra las cuatro esquinas.', mesh: 'Arrastra los puntos, o usa los controles para curvar.', liq: df.brush === 'push' ? 'Arrastra sobre la imagen para empujarla.' : 'Mantén pulsado sobre la zona.' }[df.mode]),
      df.mode === 'liq' ? chips(LIQ, df.brush, (v) => { df.brush = v; refresh(); }, 'Pincel') : null,
      group(btn('Aplicar', 'check', () => { applyDeform(); startDeform(); refresh(); redraw(); }, { class: 'main', disabled: !D?.dirty }), btn('Descartar', 'x', () => { startDeform(); refresh(); redraw(); }, { disabled: !D?.dirty })),
      ...(df.mode === 'liq' ? [sizeSlider(df), slider('Fuerza', { min: 5, value: df.force, input: (v) => { df.force = v; } })] : []), ...(df.mode === 'mesh' ? [pre('bend', 'Curvar'), pre('bulge', 'Abombar')] : []),
    ];
  },
};

// ── Fusionar ─────────────────────────────────────────────────────────────────
export const BLENDS = [['source-over', 'Normal'], ['multiply', 'Multiplicar'], ['screen', 'Trama'], ['overlay', 'Superponer'], ['soft-light', 'Luz suave'], ['hard-light', 'Luz fuerte'], ['darken', 'Oscurecer'], ['lighten', 'Aclarar'], ['color-dodge', 'Sobreexponer'], ['color-burn', 'Subexponer'], ['difference', 'Diferencia'], ['exclusion', 'Exclusión'], ['hue', 'Tono'], ['saturation', 'Saturación'], ['color', 'Color'], ['luminosity', 'Luminosidad']];
const fu = { fade: 'off' }; let F = null, fd = null;
/** Máscara = base × borde suave × degradado. Mientras no se cambie de capa, se puede reajustar sin acumular. */
function fadeFor(l) { if (!F || F.id !== l.id || F.out !== l.mask) F = { id: l.id, base: l.mask, out: l.mask, soft: 0, g: null }; return F; }
function fadeRender(l, small) {
  const f = fadeFor(l); if (!f.soft && !f.g) { l.mask = f.out = f.base; return; }
  const k = small ? Math.min(1, 1100 / Math.max(l.src.width, l.src.height)) : 1, W = l.src.width, H = l.src.height, c = canvas(W * k, H * k), g = cx(c);
  if (f.base) g.drawImage(f.base, 0, 0, c.width, c.height); else { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  let out = c;
  if (f.soft) { // el borde se mide sobre lo visible: también cuenta la transparencia propia de la foto
    const v = canvas(c.width, c.height), a = cx(v); a.drawImage(c, 0, 0); a.globalCompositeOperation = 'destination-in'; a.drawImage(l.src, 0, 0, c.width, c.height); out = gl.adjust(v, { blur: f.soft * .0009 }, c.width, c.height, true);
  }
  if (f.g) { const o = cx(out); o.save(); o.scale(c.width / W, c.height / H); o.globalCompositeOperation = 'destination-in'; const { type, a, b } = f.g; const gr = type === 'radial' ? o.createRadialGradient(...a, 0, ...a, Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]))) : o.createLinearGradient(...a, ...b); for (let i = 0; i <= 10; i++) { const t = i / 10; gr.addColorStop(t, `rgba(0,0,0,${1 - t * t * (3 - 2 * t)})`); } o.fillStyle = gr; o.fillRect(0, 0, W, H); o.restore(); }
  l.mask = f.out = out;
}
const blend = {
  ...base,
  leave() { F = null; gl.freeTextures(); },
  down(p) { const l = active(); if (fu.fade === 'off' || !l) return base.down(p); if (!usable(l)) return; vectorToImage(l); fd = { l, a: local(l, p), p, prev: fadeFor(l).g }; },
  move(p, a) { if (!fd) return base.move(p, a); fd.b = local(fd.l, p); fd.pv = p; if (Math.hypot(p.x - fd.p.x, p.y - fd.p.y) > 6) { fd.on = true; fadeFor(fd.l).g = { type: fu.fade, a: fd.a, b: fd.b }; fd.go = true; } },
  frame() { if (fd?.go) { fd.go = false; fadeRender(fd.l, true); } },
  up(p) { if (!fd) return base.up(p); const f = fd; fd = null; if (f.on) { fadeRender(f.l); commit('Desvanecer'); } },
  cancel() { if (!fd) return base.cancel(); const f = fd; fd = null; if (f.on) { F.g = f.prev; fadeRender(f.l); } },
  pinchStart(p) { return fu.fade === 'off' && base.pinchStart(p); },
  overlay(o) { if (fu.fade === 'off') return base.overlay(o); if (fd?.pv) { line(o, [[fd.p.x, fd.p.y], [fd.pv.x, fd.pv.y]], false); knob(o, [fd.p.x, fd.p.y], 7, ACC); knob(o, [fd.pv.x, fd.pv.y], 7); } },
  panel() {
    const l = active(); if (!l) return [needLayer()]; const s = l.shadow, u = Math.max(S.w, S.h), sh = (k, label, max, scale, fmt) => slider(label, { min: k === 'x' || k === 'y' ? -max : 0, max, step: .1, value: s[k] / scale, fmt, input: (v) => { s[k] = v * scale; redraw(); }, change: () => commit('Sombra') });
    return [
      el('div', { class: 'sub' }, 'Modo de fusión'), chips(BLENDS, l.blend, (v) => { l.blend = v; commit('Fusión'); }, 'Modo de fusión'), opacity(l),
      el('div', { class: 'sub' }, 'Desvanecer'), chips([['off', 'No'], ['linear', 'Lineal'], ['radial', 'Radial']], fu.fade, (v) => { fu.fade = v; refresh(); redraw(); }, 'Desvanecer'),
      fu.fade !== 'off' ? note(fu.fade === 'linear' ? 'Arrastra desde donde se ve hasta donde debe desaparecer.' : 'Arrastra desde el centro hacia fuera.') : null,
      F && F.id === l.id && F.out === l.mask && F.g ? btn('Quitar desvanecido', 'x', () => { F.g = null; fadeRender(l); commit('Quitar desvanecido'); }) : null,
      slider('Difuminar todo el borde', { value: F && F.id === l.id && F.out === l.mask ? F.soft : 0, def: 0, input: (v) => { vectorToImage(l); fadeFor(l).soft = v; fadeRender(l, true); redraw(); }, change: () => { fadeRender(l); commit('Difuminar borde'); } }),
      note('Para suavizar solo una parte, usa Borrador › Suavizar borde.'),
      index(l) > 0 ? toggle('Mostrar solo dentro de la capa de abajo', l.clip, (v) => { l.clip = v; commit('Recortar con la capa de abajo'); }) : null,
      toggle('Sombra', !!s, (v) => { l.shadow = v ? { x: 0, y: u * .012, blur: u * .025, color: '#000000', a: .5 } : null; commit('Sombra'); }),
      ...(s ? [sh('a', 'Intensidad', 1, 1, (v) => Math.round(v * 100) + ' %'), sh('blur', 'Desenfoque', 10, u / 100, (v) => v.toFixed(1).replace('.', ',')), sh('x', 'Horizontal', 10, u / 100, (v) => v.toFixed(1).replace('.', ',')), sh('y', 'Vertical', 10, u / 100, (v) => v.toFixed(1).replace('.', ',')), color('Color de la sombra', s.color, (c) => { s.color = c; commit('Sombra'); })] : []),
    ];
  },
};

// ── Ajustar ──────────────────────────────────────────────────────────────────
const ADJ = [['expo', 'Exposición'], ['con', 'Contraste'], ['hig', 'Luces'], ['sha', 'Sombras'], ['sat', 'Saturación'], ['temp', 'Temperatura']];
const TUNE = [...ADJ.map((x) => x[0]), 'blur'], FX = ['noise', 'grain', 'ncol', 'sharp', 'bloom', 'vig', 'chroma', 'pix'];
const dropAdj = (l, keys) => { const a = { ...(l.adj || {}) }; for (const k of keys) delete a[k]; l.adj = Object.keys(a).length ? a : null; };
const adjSet = (l, k, scale) => ({ input: (v) => { l.adj = { ...(k === 'noise' ? { grain: .0012 } : {}), ...(l.adj || {}), [k]: v * scale }; live.add(l.id); redraw(); }, change: () => { live.delete(l.id); commit('Efectos'); } });
const effects = {
  ...base, leave() { live.clear(); gl.freeTextures(); },
  panel() {
    const l = active(); if (!l) return [needLayer()]; const a = l.adj || {}, u = Math.max(S.w, S.h) / 100, sub = (t) => el('div', { class: 'sub' }, t), one = (v) => v.toFixed(1).replace('.', ',');
    const fx = (t, k, scale, max = 100, o = {}) => slider(t, { max, value: (a[k] || 0) / scale, def: 0, ...adjSet(l, k, scale), ...o });
    const ring = (k, t, first) => [toggle(t, !!l[k], (v) => { l[k] = v ? first : null; commit(t); }),
      ...(l[k] ? [color('Color', l[k].color, (c) => { l[k].color = c; commit(t); }), slider('Tamaño', { min: .1, max: k === 'glow' ? 20 : 6, step: .1, value: l[k].size / u, fmt: one, input: (v) => { l[k].size = v * u; redraw(); }, change: () => commit(t) }),
        k === 'glow' ? slider('Intensidad', { min: 5, value: l.glow.a * 100, fmt: (v) => Math.round(v) + ' %', input: (v) => { l.glow.a = v / 100; redraw(); }, change: () => commit(t) }) : null] : [])];
    return [
      sub('Alrededor'), ...ring('glow', 'Brillo alrededor', { color: '#ffffff', size: u * 5, a: .6 }), ...ring('line', 'Contorno', { color: '#ffffff', size: u * .6 }),
      l.locked && !l.mask ? note('El brillo y el contorno se ven en capas recortadas o más pequeñas que el lienzo.') : l.clip ? note('Una capa que se muestra dentro de otra no enseña su brillo ni su contorno.') : null,
      sub('Textura'), fx('Ruido', 'noise', .01, 100, { change: () => { live.delete(l.id); commit('Ruido'); } }),
      ...(a.noise ? [slider('Tamaño del grano', { min: .4, max: 8, step: .1, value: (a.grain || .0012) * 1000, fmt: one, ...adjSet(l, 'grain', .001) }), toggle('Ruido de color', !!a.ncol, (v) => { l.adj = { ...l.adj, ncol: v ? 1 : 0 }; commit('Ruido'); })] : []),
      fx('Nitidez', 'sharp', .01), fx('Pixelar', 'pix', .0004),
      sub('Luz'), fx('Resplandor', 'bloom', .01), fx('Viñeta', 'vig', .01), fx('Desfase de color', 'chroma', .0002),
      group(btn('Quitar efectos', 'rotate-ccw', () => { dropAdj(l, FX); l.glow = l.line = null; commit('Quitar efectos'); }, { disabled: !l.glow && !l.line && !['noise', 'sharp', 'bloom', 'vig', 'chroma', 'pix'].some((k) => a[k]) })),
    ];
  },
};
const tune = {
  ...base, leave() { live.clear(); gl.freeTextures(); },
  panel() {
    const l = active(); if (!l) return [needLayer()]; const a = l.adj || {};
    const set = (k, scale) => ({ input: (v) => { l.adj = { ...(l.adj || {}), [k]: v * scale }; live.add(l.id); redraw(); }, change: () => { live.delete(l.id); commit('Ajustes'); } });
    return [note('Iguala la luz y el color de una capa con el resto. Solo cambia «' + l.name + '».'), ...ADJ.map(([k, t]) => slider(t, { min: -100, value: (a[k] || 0) * 100, def: 0, ...set(k, .01) })),
      slider('Desenfoque', { max: 100, value: (a.blur || 0) / .0004, def: 0, ...set('blur', .0004) }), group(btn('Quitar ajustes', 'rotate-ccw', () => { dropAdj(l, TUNE); commit('Quitar ajustes'); }, { disabled: !TUNE.some((k) => a[k]) }))];
  },
};

// ── Texto y formas ───────────────────────────────────────────────────────────
let typing = 0;
const restyle = (l, f, label, now = true) => { f(l.data); const c = [l.x, l.y]; refreshVector(l); [l.x, l.y] = c; redraw(); if (now) commit(label); };
const viewCenter = () => { const [x, y] = toDoc(V.w / 2, V.h / 2); return [clamp(x, 0, S.w), clamp(y, 0, S.h)]; };
export async function addText(ink) {
  await loadFont('Archivo'); const [x, y] = viewCenter();
  const l = makeLayer({ name: 'Texto', kind: 'text', x, y, data: { text: 'Tu texto', font: 'Archivo', px: Math.max(12, Math.min(S.w, S.h) * .13), color: ink, align: 'center', lh: 1.1, ls: 0, ow: 0, oc: '#111111', bg: null, density: 1, stretch: 1 } });
  refreshVector(l); insert(l, S.layers.length); commit('Añadir texto'); const t = document.querySelector('#panel textarea'); t?.focus(); t?.select();
}
const text = {
  ...base,
  panel() {
    const l = active(), add = btn('Añadir texto', 'plus', () => app.addText(), { class: l?.kind === 'text' ? '' : 'main' });
    if (l?.kind !== 'text') return [group(add), note('También puedes tocar un texto que ya exista para cambiarlo.')];
    const d = l.data, ta = el('textarea', { rows: 2, 'aria-label': 'Texto', oninput: (e) => { restyle(l, (x) => { x.text = e.target.value; }, '', false); l.name = e.target.value.split('\n')[0].slice(0, 24) || 'Texto'; clearTimeout(typing); typing = setTimeout(() => commit('Escribir'), 500); } }); ta.value = d.text;
    return [ta, el('div', { class: 'chips fonts', role: 'group', 'aria-label': 'Letra' }, FONTS.map(([n, f, w]) => el('button', { type: 'button', class: 'chip', style: `font-family:"${f}";font-weight:${w}`, 'aria-pressed': String(d.font === f), onclick: async () => { await loadFont(f); restyle(l, (x) => { x.font = f; }, 'Cambiar letra'); } }, n))),
      color('Color', d.color, (c) => restyle(l, (x) => { x.color = c; }, 'Color')),
      group(chips([['left', 'Izquierda', 'align-left'], ['center', 'Centro', 'align-center'], ['right', 'Derecha', 'align-right']], d.align, (v) => restyle(l, (x) => { x.align = v; }, 'Alinear'), 'Alineación')),
      slider('Contorno', { max: 20, step: .5, value: d.ow * 100, def: 0, fmt: (v) => v.toFixed(1).replace('.', ','), input: (v) => restyle(l, (x) => { x.ow = v / 100; }, '', false), change: () => { commit('Contorno'); } }), d.ow ? color('Color del contorno', d.oc, (c) => restyle(l, (x) => { x.oc = c; }, 'Contorno')) : null,
      slider('Interlineado', { min: 70, max: 200, value: d.lh * 100, def: 110, fmt: (v) => Math.round(v) + ' %', input: (v) => restyle(l, (x) => { x.lh = v / 100; }, '', false), change: () => commit('Interlineado') }),
      'letterSpacing' in cx(probe) ? slider('Espacio entre letras', { min: -12, max: 60, value: d.ls, def: 0, input: (v) => restyle(l, (x) => { x.ls = v; }, '', false), change: () => commit('Espaciado') }) : null,
      color('Fondo', d.bg, (c) => restyle(l, (x) => { x.bg = c; }, 'Fondo del texto'), { none: true }), group(add, btn('Curvar o deformar', 'spline', () => { df.mode = 'mesh'; app.setTool('deform'); }))];
  },
};
const shapes = {
  ...base,
  panel() {
    const l = active(), is = l?.kind === 'shape', d = is ? l.data : null, u = Math.min(S.w, S.h);
    const add = (k) => { const [x, y] = viewCenter(), ln = k === 'line' || k === 'arrow', n = makeLayer({ name: SHAPES.find((s) => s[0] === k)[1], kind: 'shape', x, y, data: { shape: k, w: u * .4, h: u * .4, fill: ln ? null : '#e5281b', stroke: ln ? '#e5281b' : null, sw: u * .015, radius: 0, density: 1, stretch: 1 } }); refreshVector(n); insert(n, S.layers.length); commit('Añadir forma'); };
    const ln = d && (d.shape === 'line' || d.shape === 'arrow');
    return [el('div', { class: 'sub' }, 'Añadir'), el('div', { class: 'chips' }, SHAPES.map(([k, t, ic]) => btn(t, ic, () => add(k)))),
      ...(is ? [ln ? null : color('Relleno', d.fill, (c) => restyle(l, (x) => { x.fill = c; }, 'Relleno'), { none: true }), color(ln ? 'Color' : 'Borde', d.stroke, (c) => restyle(l, (x) => { x.stroke = c || (ln ? '#111111' : null); }, 'Borde'), { none: !ln }),
        d.stroke ? slider('Grosor', { min: .2, max: 15, step: .1, value: d.sw / u * 100, fmt: (v) => v.toFixed(1).replace('.', ','), input: (v) => restyle(l, (x) => { x.sw = v * u / 100; }, '', false), change: () => commit('Grosor') }) : null,
        d.shape === 'rect' ? slider('Redondeo', { value: d.radius * 100, fmt: (v) => Math.round(v) + ' %', input: (v) => restyle(l, (x) => { x.radius = v / 100; }, '', false), change: () => commit('Redondeo') }) : null] : [note('Truco: pon una foto encima de una forma y, en Fusionar, activa «Mostrar solo dentro de la capa de abajo».')])];
  },
};

// ── Encuadrar ────────────────────────────────────────────────────────────────
const cr = { mode: 'crop', ratio: 0, r: null, ang: 0 }; let cd = null, from = null, sz = null;
const RATIOS = [[0, 'Libre'], [-1, 'Original'], [1, '1:1'], [4 / 5, '4:5'], [3 / 4, '3:4'], [2 / 3, '2:3'], [9 / 16, '9:16'], [5 / 4, '5:4'], [4 / 3, '4:3'], [3 / 2, '3:2'], [16 / 9, '16:9']];
export const SIZES = [['1080×1080', 1080, 1080], ['1080×1350', 1080, 1350], ['1080×1920', 1080, 1920], ['1920×1080', 1920, 1080], ['2480×3508 (A4)', 2480, 3508], ['3000×3000', 3000, 3000]];
function resetCrop() { cr.r = { x: 0, y: 0, w: S.w, h: S.h }; cr.ratio = 0; cr.ang = 0; from = null; sz = { w: S.w, h: S.h }; }
const cropDirty = () => cr.r && (cr.ang || Math.abs(cr.r.x) > .5 || Math.abs(cr.r.y) > .5 || Math.abs(cr.r.w - S.w) > .5 || Math.abs(cr.r.h - S.h) > .5);
function setRatio(v) { cr.ratio = v; const q = v === -1 ? S.w / S.h : v; if (q) { const w = Math.min(S.w, S.h * q), h = w / q; cr.r = { x: (S.w - w) / 2, y: (S.h - h) / 2, w, h }; } refresh(); redraw(); }
function straighten(v) { // gira todo y amplía lo justo para no dejar esquinas vacías
  from ??= S.layers.map((l) => ({ ...l })); cr.ang = v; const a = v * Math.PI / 180, t = Math.abs(a), k = Math.cos(t) + Math.max(S.w / S.h, S.h / S.w) * Math.sin(t), m = mul([1, 0, 0, 1, S.w / 2, S.h / 2], mul(trs(0, 0, a, k, k), [1, 0, 0, 1, -S.w / 2, -S.h / 2]));
  S.layers.forEach((l, i) => { const o = from[i]; [l.x, l.y] = apply(m, o.x, o.y); l.sx = o.sx * k; l.sy = o.sy * k; l.rot = o.rot + a; }); redraw();
}
function doCrop() {
  if (!cropDirty()) return; const r = cr.r, w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h)); for (const l of S.layers) { l.x -= r.x; l.y -= r.y; }
  S.w = w; S.h = h; from = null; commit('Encuadrar'); resetCrop(); fit(); refresh();
}
function resizeDoc(w, h, scale) {
  const k = scale ? Math.min(w / S.w, h / S.h) : 1; for (const l of S.layers) { l.x = (l.x - S.w / 2) * k + w / 2; l.y = (l.y - S.h / 2) * k + h / 2; l.sx *= k; l.sy *= k; }
  S.w = w; S.h = h; for (const l of S.layers) settle(l); commit('Tamaño del lienzo'); resetCrop(); fit(); refresh();
}
function turnDoc(d) {
  const m = d ? trs(S.h / 2, S.w / 2, Math.PI / 2, 1, 1) : trs(S.w / 2, S.h / 2, 0, -1, 1); for (const l of S.layers) { [l.x, l.y] = apply(m, l.x - S.w / 2, l.y - S.h / 2); if (d) l.rot += Math.PI / 2; else { l.sx *= -1; l.rot *= -1; } }
  if (d) [S.w, S.h] = [S.h, S.w]; commit(d ? 'Girar lienzo' : 'Voltear lienzo'); resetCrop(); fit(); refresh();
}
let scaleToo = true;
const frame = {
  enter() { resetCrop(); V.noClip = true; }, leave() { V.noClip = false; cd = null; if (from) { from = null; revert(); } },
  pending: () => cropDirty(), discard() { if (from) { from = null; revert(); } resetCrop(); },
  sync() { if (!cr.r || (sz && (sz.w !== S.w || sz.h !== S.h))) resetCrop(); },
  down(p) {
    if (cr.mode !== 'crop') return 'pan'; const r = cr.r, q = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map((c) => toView(...c)), t = p.touch ? 30 : 14;
    const L = Math.abs(p.x - q[0][0]) < t, R = Math.abs(p.x - q[2][0]) < t, T = Math.abs(p.y - q[0][1]) < t, B = Math.abs(p.y - q[2][1]) < t, inX = p.x > q[0][0] - t && p.x < q[2][0] + t, inY = p.y > q[0][1] - t && p.y < q[2][1] + t;
    if (!inX || !inY) return 'pan'; const ex = R ? 1 : L ? -1 : 0, ey = B ? 1 : T ? -1 : 0; cd = { p, r: { ...r }, ex, ey };
  },
  move(p) {
    if (!cd) return; const d = cd, o = d.r, dx = p.dx - d.p.dx, dy = p.dy - d.p.dy, q = cr.ratio === -1 ? S.w / S.h : cr.ratio, min = 16 / V.s, sn = 8 / V.s, snap = (v, m) => (Math.abs(v) < sn ? 0 : Math.abs(v - m) < sn ? m : v);
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    if (!d.ex && !d.ey) { x0 = snap(x0 + dx, S.w - o.w); y0 = snap(y0 + dy, S.h - o.h); cr.r = { ...o, x: x0, y: y0 }; return; }
    if (d.ex > 0) x1 = Math.max(x0 + min, snap(x1 + dx, S.w)); if (d.ex < 0) x0 = Math.min(x1 - min, snap(x0 + dx, S.w)); if (d.ey > 0) y1 = Math.max(y0 + min, snap(y1 + dy, S.h)); if (d.ey < 0) y0 = Math.min(y1 - min, snap(y0 + dy, S.h));
    if (q) {
      let w = x1 - x0, h = y1 - y0; if (d.ex && (!d.ey || w / h > q)) h = w / q; else w = h * q;
      if (!d.ex) { const c = o.x + o.w / 2; x0 = c - w / 2; x1 = c + w / 2; } else if (d.ex > 0) x1 = x0 + w; else x0 = x1 - w;
      if (!d.ey) { const c = o.y + o.h / 2; y0 = c - h / 2; y1 = c + h / 2; } else if (d.ey > 0) y1 = y0 + h; else y0 = y1 - h;
    }
    cr.r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  },
  up() { if (cd) { cd = null; refresh(); } }, cancel() { if (cd) cr.r = cd.r; cd = null; },
  overlay(o) {
    if (!cr.r) return; const r = cr.mode === 'crop' ? cr.r : { x: 0, y: 0, w: S.w, h: S.h }, [x, y] = toView(r.x, r.y), w = r.w * V.s, h = r.h * V.s;
    o.fillStyle = 'rgba(20,20,20,.62)'; o.beginPath(); o.rect(0, 0, V.w, V.h); o.rect(x, y, w, h); o.fill('evenodd');
    line(o, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); if (cr.mode !== 'crop') return;
    if (cd || cr.ang) { o.strokeStyle = 'rgba(255,255,255,.55)'; o.lineWidth = 1; o.beginPath(); for (const t of [1 / 3, 2 / 3]) { o.moveTo(x + w * t, y); o.lineTo(x + w * t, y + h); o.moveTo(x, y + h * t); o.lineTo(x + w, y + h * t); } o.stroke(); }
    o.strokeStyle = '#fff'; o.lineWidth = 4; o.lineCap = 'round'; const n = Math.min(20, w / 3, h / 3); o.beginPath();
    for (const [a, b, i, j] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) { o.moveTo(a + i * n, b); o.lineTo(a, b); o.lineTo(a, b + j * n); } o.stroke();
    o.font = '600 12px Archivo, sans-serif'; const t = Math.round(r.w) + ' × ' + Math.round(r.h), tw = o.measureText(t).width; const ty = clamp(y - 12, 18, V.h - 8), tx = clamp(x + w / 2 - tw / 2, 6, V.w - tw - 6); o.fillStyle = 'rgba(0,0,0,.7)'; o.fillRect(tx - 6, ty - 13, tw + 12, 18); o.fillStyle = '#fff'; o.fillText(t, tx, ty);
  },
  panel() {
    const mode = chips([['crop', 'Recorte', 'crop'], ['size', 'Lienzo', 'scan']], cr.mode, (v) => { if (from) { from = null; revert(); } resetCrop(); cr.mode = v; refresh(); redraw(); }, 'Modo');
    if (cr.mode === 'crop') return [mode, chips(RATIOS, cr.ratio, setRatio, 'Proporción'), group(btn('Aplicar', 'check', doCrop, { class: 'main', disabled: !cropDirty() }), btn('Restablecer', 'rotate-ccw', () => { if (from) { from = null; revert(); } resetCrop(); refresh(); redraw(); }, { disabled: !cropDirty() }), btn('Girar 90°', 'rotate-cw', () => turnDoc(1)), btn('Voltear', 'flip-vertical-2', () => turnDoc(0))),
      slider('Enderezar', { min: -45, max: 45, step: .1, value: cr.ang, def: 0, fmt: (v) => v.toFixed(1).replace('.', ',') + '°', input: straighten, change: refresh })];
    const f = (k) => el('input', { type: 'number', min: 16, max: 16000, value: Math.round(sz[k]), inputMode: 'numeric', 'aria-label': k === 'w' ? 'Ancho en píxeles' : 'Alto en píxeles', onchange: (e) => { sz[k] = clamp(Math.round(+e.target.value) || S[k], 16, 16000); e.target.value = sz[k]; } }), W = f('w'), H = f('h');
    const go = (w, h) => { const k = fitScale(w, h); if (k < 1) { toast('Ese tamaño es demasiado grande para este dispositivo.'); return; } if (w !== S.w || h !== S.h) resizeDoc(w, h, scaleToo); };
    return [mode, el('div', { class: 'dims' }, W, el('span', {}, '×'), H, el('span', {}, 'px'), btn('Cambiar', 'check', () => go(+W.value || S.w, +H.value || S.h), { class: 'main' })), toggle('Escalar también las capas', scaleToo, (v) => { scaleToo = v; }), el('div', { class: 'chips' }, SIZES.map(([t, w, h]) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(S.w === w && S.h === h), onclick: () => go(w, h) }, t))),
      color('Color de fondo', S.bg, (c) => { S.bg = c; commit('Fondo'); }, { none: true })];
  },
};

export const TOOLS = {
  move: { label: 'Mover', icon: 'move', key: 'v', ...base, panel: movePanel },
  cut: { label: 'Recortar', icon: 'scissors', key: 'r', ...cutTool },
  erase: { label: 'Borrador', icon: 'eraser', key: 'e', ...eraser },
  frame: { label: 'Encuadrar', icon: 'crop', key: 'c', ...frame },
  deform: { label: 'Deformar', icon: 'grid-3x3', key: 'd', ...deform },
  blend: { label: 'Fusionar', icon: 'blend', key: 'f', ...blend },
  remove: { label: 'Quitar', icon: 'sparkles', key: 'q', ...removeTool },
  clone: { label: 'Clonar', icon: 'stamp', key: 'k', ...clone },
  tune: { label: 'Ajustar', icon: 'sliders-horizontal', key: 'a', ...tune },
  fx: { label: 'Efectos', icon: 'wand-sparkles', key: 'x', ...effects },
  text: { label: 'Texto', icon: 'type', key: 't', ...text },
  brush: { label: 'Pincel', icon: 'brush', key: 'b', ...pencil },
  shapes: { label: 'Formas', icon: 'shapes', key: 'g', ...shapes },
};
export const brushSize = (k) => { const c = { cut, remove: rm, erase: er, brush: br, clone: cl, deform: df }[k]; return c; };
