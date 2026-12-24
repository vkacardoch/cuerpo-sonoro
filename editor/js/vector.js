import { canvas, cx } from './util.js';

export const FONTS = [
  ['Archivo', 'Archivo', 700], ['Archivo Black', 'Archivo Black', 400], ['Anton', 'Anton', 400], ['Bebas Neue', 'Bebas Neue', 400],
  ['Playfair', 'Playfair Display', 700], ['Abril Fatface', 'Abril Fatface', 400], ['Caveat', 'Caveat', 700], ['Pacifico', 'Pacifico', 400], ['Space Mono', 'Space Mono', 700],
];
const weight = (f) => FONTS.find((x) => x[1] === f)?.[2] || 400;
export const cssFont = (f, px) => `${weight(f)} ${px}px "${f}", sans-serif`;
export const loadFont = (f) => document.fonts.load(cssFont(f, 40), 'Áéñ').catch(() => {});

const SIDE = 4096;
const dens = (w, h) => Math.max(.05, Math.min(2, SIDE / Math.max(w, h, 1)));

function text(d) {
  const lines = (d.text || ' ').split('\n'), m = cx(canvas(1, 1));
  m.font = cssFont(d.font, 100); if ('letterSpacing' in m) m.letterSpacing = (d.ls || 0) + 'px';
  const w100 = Math.max(10, ...lines.map((l) => m.measureText(l).width)), px = d.px, lh = d.lh || 1.1;
  const pad = px * (.22 + (d.ow || 0)) + (d.bg ? px * .12 : 0), W = w100 * px / 100 + pad * 2, H = lines.length * lh * px + pad * 2, q = dens(W, H);
  const c = canvas(W * q, H * q), g = cx(c); g.scale(q, q);
  if (d.bg) { g.fillStyle = d.bg; g.beginPath(); g.roundRect ? g.roundRect(0, 0, W, H, px * .12) : g.rect(0, 0, W, H); g.fill(); }
  g.font = cssFont(d.font, px); if ('letterSpacing' in g) g.letterSpacing = (d.ls || 0) * px / 100 + 'px';
  g.textBaseline = 'middle'; g.textAlign = d.align; g.lineJoin = 'round';
  const x = d.align === 'left' ? pad : d.align === 'right' ? W - pad : W / 2;
  const each = (f) => lines.forEach((l, i) => f(l, x, pad + (i + .5) * lh * px));
  if (d.ow) { g.strokeStyle = d.oc; g.lineWidth = d.ow * px * 2; each((l, a, b) => g.strokeText(l, a, b)); }
  g.fillStyle = d.color; each((l, a, b) => g.fillText(l, a, b));
  return { c, density: q };
}

export const SHAPES = [['rect', 'Rectángulo', 'square'], ['ellipse', 'Elipse', 'circle'], ['triangle', 'Triángulo', 'triangle'], ['star', 'Estrella', 'star'], ['heart', 'Corazón', 'heart'], ['line', 'Línea', 'minus'], ['arrow', 'Flecha', 'arrow-right']];

function shape(d) {
  const line = d.shape === 'line' || d.shape === 'arrow', sw = line ? Math.max(1, d.sw) : d.stroke ? d.sw : 0, p = sw / 2 + 1;
  const w = Math.max(1, d.w), h = line ? Math.max(1, d.shape === 'arrow' ? sw * 4 : sw) : Math.max(1, d.h);
  const W = w + p * 2, H = h + p * 2, q = dens(W, H), c = canvas(W * q, H * q), g = cx(c);
  g.scale(q, q); g.translate(p, p); g.lineJoin = d.shape === 'star' || d.shape === 'triangle' ? 'miter' : 'round'; g.lineCap = 'round'; g.beginPath();
  if (line) {
    g.strokeStyle = d.stroke || d.fill || '#000'; g.lineWidth = sw; const y = h / 2, a = sw * 2;
    g.moveTo(0, y); g.lineTo(w, y);
    if (d.shape === 'arrow') { g.moveTo(w - a, y - a); g.lineTo(w, y); g.lineTo(w - a, y + a); }
    g.stroke(); return { c, density: q };
  }
  if (d.shape === 'rect') { const r = Math.min(w, h) / 2 * (d.radius || 0); g.roundRect ? g.roundRect(0, 0, w, h, r) : g.rect(0, 0, w, h); }
  if (d.shape === 'ellipse') g.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 7);
  if (d.shape === 'triangle') { g.moveTo(w / 2, 0); g.lineTo(w, h); g.lineTo(0, h); g.closePath(); }
  if (d.shape === 'star') { for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? .4 : 1; g.lineTo(w / 2 + Math.cos(a) * r * w / 2 / .951, h * .5528 + Math.sin(a) * r * h * .5528); } g.closePath(); }
  if (d.shape === 'heart') {
    g.moveTo(w * .5, h); g.bezierCurveTo(w * -.25, h * .5, w * .05, h * -.12, w * .3, 0); g.bezierCurveTo(w * .42, 0, w * .5, h * .12, w * .5, h * .22);
    g.bezierCurveTo(w * .5, h * .12, w * .58, 0, w * .7, 0); g.bezierCurveTo(w * .95, h * -.12, w * 1.25, h * .5, w * .5, h); g.closePath();
  }
  if (d.fill) { g.fillStyle = d.fill; g.fill(); }
  if (d.stroke && d.sw) { g.strokeStyle = d.stroke; g.lineWidth = d.sw; g.stroke(); }
  return { c, density: q };
}
export const rasterVector = (kind, d) => (kind === 'text' ? text(d) : shape(d));
