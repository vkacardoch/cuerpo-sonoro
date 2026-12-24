// Piezas de interfaz: controles del panel, avisos y diálogos.
import { el } from './util.js';
import { icon } from './icons.js';

export const group = (...k) => el('div', { class: 'row' }, ...k);
export function btn(label, ic, onclick, o = {}) {
  return el('button', { type: 'button', class: 'btn ' + (o.class || ''), onclick, disabled: !!o.disabled, title: o.title || (o.only ? label : null), 'aria-label': o.only ? label : null, 'aria-pressed': o.pressed == null ? null : String(o.pressed) },
    ic ? el('span', { class: 'ic', html: icon(ic) }) : null, o.only ? null : el('span', {}, label));
}
/** Opciones excluyentes. items: [valor, etiqueta, icono?] */
export function chips(items, value, on, label) {
  return el('div', { class: 'chips', role: 'group', 'aria-label': label || null }, items.map(([v, t, ic]) =>
    el('button', { type: 'button', class: 'chip', 'aria-pressed': String(v === value), onclick: () => on(v) }, ic ? el('span', { class: 'ic', html: icon(ic) }) : null, t)));
}
export function slider(label, { min = 0, max = 100, step = 1, value, def = null, fmt = (v) => Math.round(v), input, change }) {
  const out = el('output', {}, fmt(value)), pct = () => r.style.setProperty('--p', (r.value - min) / (max - min));
  const r = el('input', { type: 'range', min, max, step, 'aria-label': label });
  r.value = value; pct();
  let dirty = false;
  r.addEventListener('input', () => { dirty = true; out.textContent = fmt(+r.value); pct(); input?.(+r.value); });
  r.addEventListener('change', () => { if (dirty) { dirty = false; change?.(+r.value); } });
  if (def != null) { let tap = 0; const reset = () => { if (+r.value === def) return; r.value = def; out.textContent = fmt(def); pct(); input?.(def); change?.(def); }; r.addEventListener('dblclick', reset); out.addEventListener('click', (e) => { if (e.timeStamp - tap < 450) reset(); tap = e.timeStamp; }); out.title = 'Doble toque: valor inicial'; out.className = 'can'; }
  return el('label', { class: 'slider' }, el('span', { class: 'lab' }, label), out, r);
}
export function toggle(label, value, on) {
  return el('label', { class: 'toggle' }, el('input', { type: 'checkbox', checked: value, onchange: (e) => on(e.target.checked) }), el('span', {}, label));
}
let picker = null;
export const setPicker = (f) => { picker = f; };
const SW = ['#ffffff', '#111111', '#e5281b', '#f7b500', '#2f9e58', '#1f6fe0'];
/** Color con muestras rápidas y cuentagotas. none: permite «sin color». */
export function color(label, value, on, { none = false } = {}) {
  const set = (v) => on(v);
  const inp = el('input', { type: 'color', value: value || '#ffffff', 'aria-label': label, onchange: (e) => set(e.target.value) });
  return el('div', { class: 'color' }, el('span', { class: 'lab' }, label), el('div', { class: 'sw' },
    none ? el('button', { type: 'button', class: 'dot none', 'aria-pressed': String(!value), title: 'Sin color', 'aria-label': 'Sin color', onclick: () => set(null) }) : null,
    el('span', { class: 'dot any', style: value ? `background:${value}` : null, title: 'Elegir color' }, inp),
    SW.map((c) => el('button', { type: 'button', class: 'dot', style: `background:${c}`, 'aria-label': 'Color ' + c, 'aria-pressed': String(c === value), onclick: () => set(c) })),
    el('button', { type: 'button', class: 'dot pick', title: 'Tomar color de la imagen', 'aria-label': 'Tomar color de la imagen', html: icon('pipette'), onclick: () => picker?.(set) })));
}
export const note = (t) => el('p', { class: 'note' }, t);

let tt = 0;
export function toast(msg, action) {
  const t = document.getElementById('toast'); t.replaceChildren(el('span', {}, msg)); if (action) t.append(el('button', { type: 'button', onclick: () => { t.hidden = true; action[1](); } }, action[0]));
  t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, action ? 6000 : 3200);
}
let depth = 0;
export async function busy(msg, f) {
  const b = document.getElementById('busy'); depth++; b.querySelector('span').textContent = msg; b.hidden = false;
  await new Promise((r) => setTimeout(r, 40));
  try { return await f((m) => { b.querySelector('span').textContent = m; }); }
  catch (e) { console.error(e); toast(e?.message && /[áéíóú ]/.test(e.message) ? e.message : 'No se pudo completar. Prueba otra vez.'); }
  finally { if (!--depth) b.hidden = true; }
}
export const isBusy = () => depth > 0;

export function dialog(title, body, actions = []) {
  const d = el('dialog', { class: 'dlg', 'aria-label': title });
  const close = () => { d.close(); };
  d.append(el('header', {}, el('h2', {}, title), btn('Cerrar', 'x', close, { only: true, class: 'ghost' })), el('div', { class: 'body' }, ...[body].flat()), actions.length ? el('footer', {}, ...actions) : '');
  d.addEventListener('close', () => d.remove()); d.addEventListener('click', (e) => { if (e.target === d) close(); });
  document.body.append(d); d.showModal(); return { d, close };
}
