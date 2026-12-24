// Escenario: encuadre, zoom, gestos y capa de guías.
import { cx, canvas } from './util.js';
import { S, composite } from './doc.js';
import { clamp } from './geom.js';

export const V = { s: 1, tx: 0, ty: 0, w: 1, h: 1, dpr: 1, fitted: true, over: null, noClip: false, flash: 0, tool: null, bare: false };
let main, top, stage, raf = 0;
const pts = new Map();
let viaTool = false, mode = null, pinch = null, space = false;
export let cursor = null;

export const toDoc = (x, y) => [(x - V.tx) / V.s, (y - V.ty) / V.s];
export const toView = (x, y) => [x * V.s + V.tx, y * V.s + V.ty];

export function fit() {
  const m = Math.min(28, V.w * .05), s = Math.min((V.w - 2 * m) / S.w, (V.h - 2 * m) / S.h);
  Object.assign(V, { s: s > 0 ? s : 1, fitted: true }); V.tx = (V.w - S.w * V.s) / 2; V.ty = (V.h - S.h * V.s) / 2; redraw();
}
export function zoomAt(x, y, k) {
  const min = Math.min(.05, 40 / Math.max(S.w, S.h)), s = clamp(V.s * k, min, 40), r = s / V.s;
  V.tx = x - (x - V.tx) * r; V.ty = y - (y - V.ty) * r; V.s = s; V.fitted = false; keep(); redraw();
}
export const zoomBy = (k) => zoomAt(V.w / 2, V.h / 2, k);
function keep() { // que el lienzo nunca se pierda de vista
  const m = 60; V.tx = clamp(V.tx, m - S.w * V.s, V.w - m); V.ty = clamp(V.ty, m - S.h * V.s, V.h - m);
}
let full = true;
/** light: la imagen no ha cambiado (o la herramienta dirá qué recuadro), basta con las guías. */
export function redraw(light) { if (light !== true) full = true; if (!raf) raf = requestAnimationFrame(draw); }

let checker = null;
function draw() {
  raf = 0; if (!S.w) return;
  const part = V.tool?.frame?.(), all = full || part === 'all'; full = false;
  const g = cx(main), d = V.dpr;
  if (all || part) {
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
  if (!all) {
    const k = V.s * d, x = Math.floor(part.x * k + V.tx * d) - 2, y = Math.floor(part.y * k + V.ty * d) - 2;
    g.beginPath(); g.rect(x, y, Math.ceil(part.w * k) + 5, Math.ceil(part.h * k) + 5); g.clip();
  }
  g.clearRect(0, 0, main.width, main.height);
  composite(g, V.s * d, V.tx * d, V.ty * d, { over: V.over, clip: !V.noClip });
  if (!checker) { const c = canvas(16, 16), k = cx(c); k.fillStyle = '#fff'; k.fillRect(0, 0, 16, 16); k.fillStyle = '#d5d5d3'; k.fillRect(0, 0, 8, 8); k.fillRect(8, 8, 8, 8); checker = c; }
  g.save(); g.globalCompositeOperation = 'destination-over'; g.beginPath(); g.rect(V.tx * d, V.ty * d, S.w * V.s * d, S.h * V.s * d); g.clip();
  const p = g.createPattern(checker, 'repeat'); g.setTransform(d, 0, 0, d, V.tx * d, V.ty * d); g.fillStyle = p; g.fillRect(0, 0, S.w * V.s, S.h * V.s); g.restore(); g.restore();
  }
  const o = cx(top); o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, top.width, top.height); o.setTransform(d, 0, 0, d, 0, 0);
  if (!V.bare) V.tool?.overlay?.(o);
  if (V.flash) ring(o, V.w / 2, V.h / 2, V.flash);
  else if (cursor && !pinch && V.tool?.brush?.()) ring(o, cursor.x, cursor.y, V.tool.brush());
}
function ring(o, x, y, size) {
  o.beginPath(); o.arc(x, y, Math.max(1.5, size / 2), 0, 7); o.lineWidth = 3; o.strokeStyle = 'rgba(0,0,0,.55)'; o.stroke(); o.lineWidth = 1.5; o.strokeStyle = '#fff'; o.stroke();
}
export function flash(size) { V.flash = size; redraw(); clearTimeout(flash.t); flash.t = setTimeout(() => { V.flash = 0; redraw(); }, 700); }
/** Color visible en un punto de la pantalla, sin guías. */
export function sample(x, y) {
  const c = canvas(1, 1, { willReadFrequently: true }), g = cx(c), [dx, dy] = toDoc(x, y);
  composite(g, 1, -Math.floor(dx), -Math.floor(dy)); const [r, gg, b, a] = g.getImageData(0, 0, 1, 1).data;
  return a ? '#' + [r, gg, b].map((v) => v.toString(16).padStart(2, '0')).join('') : null;
}

function pt(e, r = stage.getBoundingClientRect()) { const x = e.clientX - r.left, y = e.clientY - r.top, [dx, dy] = toDoc(x, y); return { x, y, dx, dy, touch: e.pointerType === 'touch', shift: e.shiftKey, alt: e.altKey }; }

export function initView(el, m, t) {
  stage = el; main = m; top = t;
  new ResizeObserver(() => {
    const r = stage.getBoundingClientRect(), cxOld = V.w / 2, cyOld = V.h / 2;
    V.w = r.width || 1; V.h = r.height || 1; V.dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const c of [main, top]) { c.width = Math.round(V.w * V.dpr); c.height = Math.round(V.h * V.dpr); }
    if (!S.w) return;
    if (V.fitted) fit(); else { V.tx += V.w / 2 - cxOld; V.ty += V.h / 2 - cyOld; }
    if (raf) { cancelAnimationFrame(raf); raf = 0; } draw();
  }).observe(stage);

  top.addEventListener('pointerdown', (e) => {
    if (!S.w) return;
    e.preventDefault(); document.activeElement?.blur?.(); try { top.setPointerCapture(e.pointerId); } catch {}
    const p = pt(e); pts.set(e.pointerId, p); cursor = p;
    if (pts.size === 1) {
      viaTool = false;
      if (space || e.button === 1) mode = 'pan';
      else { mode = 'tool'; if (V.tool?.down?.(p) === 'pan') { mode = 'pan'; viaTool = true; } }
    } else if (pts.size === 2) {
      if (mode === 'tool' || viaTool) V.tool?.cancel?.();
      const [a, b] = [...pts.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), mx, my };
      const [dx, dy] = toDoc(mx, my); mode = V.tool?.pinchStart?.({ x: mx, y: my, dx, dy, a, b }) ? 'pinch' : 'zoom';
    }
    redraw();
  });
  top.addEventListener('pointermove', (e) => {
    const r = stage.getBoundingClientRect(), p = pt(e, r); cursor = p;
    const old = pts.get(e.pointerId);
    if (!old) { V.tool?.hover?.(p); if (V.tool?.brush?.() || V.tool?.hover) redraw(true); return; }
    pts.set(e.pointerId, p);
    if (mode === 'pan') { V.tx += p.x - old.x; V.ty += p.y - old.y; V.fitted = false; keep(); }
    else if (mode === 'tool') { const ev = e.getCoalescedEvents?.() || []; V.tool?.move?.(p, ev.length > 1 ? ev.map((q) => pt(q, r)) : [p]); if (V.tool?.lite) { redraw(true); return; } }
    else if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y), an = Math.atan2(b.y - a.y, b.x - a.x);
      if (mode === 'pinch') { let r = an - pinch.a; r = Math.atan2(Math.sin(r), Math.cos(r)); V.tool.pinch(d / (pinch.d || 1), r, (mx - pinch.mx) / V.s, (my - pinch.my) / V.s); }
      else { V.tx += mx - pinch.mx; V.ty += my - pinch.my; zoomAt(mx, my, d / (pinch.d || 1)); Object.assign(pinch, { d, mx, my, a: an }); }
    }
    redraw();
  });
  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = e.type === 'pointerup' ? pt(e) : pts.get(e.pointerId); pts.delete(e.pointerId);
    if (mode === 'tool' || (mode === 'pan' && viaTool)) { if (e.type === 'pointercancel') V.tool?.cancel?.(); else V.tool?.up?.(p); mode = null; }
    else if (mode === 'pinch') { V.tool?.pinchEnd?.(); mode = 'done'; }
    else if (mode === 'zoom') mode = 'done';
    if (!pts.size) { mode = null; pinch = null; }
    if (e.pointerType === 'touch') cursor = null;
    redraw();
  };
  top.addEventListener('pointerup', end); top.addEventListener('pointercancel', end);
  top.addEventListener('pointerleave', () => { if (!pts.size) { cursor = null; redraw(true); } });
  top.addEventListener('dblclick', () => V.tool?.dbl?.());
  stage.addEventListener('wheel', (e) => {
    if (!S.w) return; e.preventDefault(); const p = pt(e);
    if (e.shiftKey) { V.tx -= e.deltaY + e.deltaX; V.fitted = false; keep(); redraw(); return; }
    zoomAt(p.x, p.y, Math.exp(-clamp(e.deltaY * (e.deltaMode ? 20 : 1), -80, 80) * (e.ctrlKey ? .01 : .003)));
  }, { passive: false });
}
export const busyPointer = () => pts.size > 0;
export function holdSpace(v) { space = v; stage.classList.toggle('pan', v); }
