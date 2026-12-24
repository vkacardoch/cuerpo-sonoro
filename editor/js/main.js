import { S, active, layer, index, onChange, changed, commit, undo, redo, canUndo, canRedo, resetHistory, insert, makeLayer, image, bounds, flatten, maxExport, sweep } from './doc.js';
import { V, initView, fit, redraw, zoomBy, holdSpace, busyPointer, sample, toDoc } from './view.js';
import { TOOLS, app, brushSize, addText, duplicate, remove, reorder, mergeDown, BLENDS, SIZES } from './tools.js';
import { btn, chips, slider, toast, busy, isBusy, dialog, group, note, setPicker } from './ui.js';
import { canvas, cx, el, fitScale, toBlob, bytes, MAX_SIDE, IMPORT_AREA, MOBILE } from './util.js';
import { icon } from './icons.js';
import { maxTexture } from './gl.js';
import { clear as dropSel } from './selection.js';
import { ver } from './versions.js';
import * as store from './store.js';

const $ = (s) => document.querySelector(s);
const files = $('#files'), projectFile = $('#project');

// ── Herramientas y panel ─────────────────────────────────────────────────────
let tool = null, want = false;
function setTool(id) {
  if (id === tool) { document.body.classList.toggle('folded'); return; }
  document.body.classList.remove('folded', 'layers-open');
  V.tool?.leave?.(); if (S.layers.length === 1 && !active()) { S.active = S.layers[0].id; renderLayers(); } tool = id; V.tool = TOOLS[id]; V.tool.enter?.();
  for (const b of $('#tools').children) { const on = b.dataset.tool === id; b.setAttribute('aria-pressed', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  $('#panel').scrollTop = 0; panel(); redraw();
}
function panel() { if (!want) { want = true; queueMicrotask(renderPanel); } }
function renderPanel() {
  want = false; const p = $('#panel'), f = document.activeElement;
  if (!tool || (f?.tagName === 'TEXTAREA' && p.contains(f) && active()?.kind === 'text')) return;
  const q = 'button,input,textarea', at = p.contains(f) ? [...p.querySelectorAll(q)].indexOf(f) : -1, label = f?.getAttribute?.('aria-label') || f?.textContent, top = p.scrollTop, side = [...p.querySelectorAll('.chips')].map((c) => c.scrollLeft), same = p.dataset.tool === tool;
  p.dataset.tool = tool; $('#panel-title').textContent = TOOLS[tool].label;
  p.replaceChildren(...TOOLS[tool].panel().flat().filter(Boolean));
  if (!same) return;
  p.scrollTop = top; p.querySelectorAll('.chips').forEach((c, i) => { c.scrollLeft = side[i] || 0; });
  const g = at >= 0 && p.querySelectorAll(q)[at]; if (g && (g.getAttribute('aria-label') || g.textContent) === label) g.focus({ preventScroll: true });
}

// ── Lista de capas ───────────────────────────────────────────────────────────
const minis = new WeakMap();
/** Miniatura; solo se rehace si cambian los píxeles de la capa. */
function thumb(l) {
  const im0 = image(l), key = ver(im0) + '/' + ver(l.src) + '/' + (l.mask ? ver(l.mask) : ''), old = minis.get(im0); if (old?.key === key && old.id === l.id) return old.c;
  const c = canvas(88, 88), g = cx(c), b = bounds(l), im = image(l), q = im.width / l.src.width, k = Math.min(80 / b.w, 80 / b.h), w = b.w * k, h = b.h * k; g.imageSmoothingQuality = 'high';
  g.drawImage(im, b.x * q, b.y * q, b.w * q, b.h * q, (88 - w) / 2, (88 - h) / 2, w, h); minis.set(im0, { key, id: l.id, c }); return c;
}
function renderLayers() {
  const ul = $('#layer-list'), l = active(), f = document.activeElement?.closest?.('li')?.dataset.id, cls = document.activeElement?.className;
  ul.replaceChildren(...[...S.layers].reverse().map((x) => {
    const info = [x.blend !== 'source-over' && BLENDS.find((b) => b[0] === x.blend)[1], x.opacity < 1 && Math.round(x.opacity * 100) + ' %', x.clip && 'dentro de la de abajo'].filter(Boolean).join(' · ');
    const li = el('li', { class: (x.id === S.active ? 'on ' : '') + (x.visible ? '' : 'off ') + (x.clip ? 'clip' : '') });
    li.dataset.id = x.id;
    const grip = el('span', { class: 'grip', html: icon('grip-vertical'), title: 'Arrastra para ordenar' }), name = el('span', { class: 'name' }, x.name, info ? el('small', {}, info) : null);
    grip.addEventListener('pointerdown', (e) => dragLayer(e, li, x));
    const pick = el('button', { type: 'button', class: 'lay', 'aria-pressed': String(x.id === S.active), onclick: () => { if (S.active !== x.id) { S.active = x.id; changed('active'); } } }, thumb(x), name);
    pick.addEventListener('dblclick', () => rename(x, name));
    li.append(grip, pick,
      btn(x.locked ? 'Desbloquear capa' : 'Bloquear capa', x.locked ? 'lock' : 'lock-open', () => { x.locked = !x.locked; commit(x.locked ? 'Bloquear' : 'Desbloquear'); }, { only: true, class: 'ghost lk' + (x.locked ? ' set' : '') }),
      btn(x.visible ? 'Ocultar capa' : 'Mostrar capa', x.visible ? 'eye' : 'eye-off', () => { x.visible = !x.visible; commit(x.visible ? 'Mostrar' : 'Ocultar'); }, { only: true, class: 'ghost ey' }));
    return li;
  }));
  if (f && cls) ul.querySelector(`[data-id="${f}"] .${cls.trim().split(/\s+/).join('.')}`)?.focus({ preventScroll: true });
  const i = l ? index(l) : -1;
  $('#layer-actions').replaceChildren(btn('Añadir foto', 'image-plus', choose, { only: true }), btn('Duplicar', 'copy', () => duplicate(active()), { only: true, disabled: !l }), btn('Combinar con la de abajo', 'arrow-down-to-line', () => mergeDown(active()), { only: true, disabled: i < 1 }), btn('Subir', 'arrow-up', () => reorder(active(), 1), { only: true, disabled: !l || i === S.layers.length - 1 }), btn('Bajar', 'arrow-down', () => reorder(active(), -1), { only: true, disabled: i < 1 }), btn('Eliminar', 'trash-2', () => remove(active()), { only: true, disabled: !l }));
  $('#count').textContent = S.layers.length;
}
function rename(l, name) {
  const i = el('input', { value: l.name, maxLength: 40, 'aria-label': 'Nombre de la capa' }); let done = false;
  const end = (ok) => { if (done) return; done = true; if (ok && i.value.trim() && i.value.trim() !== l.name) { l.name = i.value.trim(); commit('Renombrar'); } else renderLayers(); };
  i.addEventListener('blur', () => end(true)); i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }); i.addEventListener('click', (e) => e.stopPropagation());
  name.closest('.lay').replaceWith(i); i.focus(); i.select();
}
function dragLayer(e, li, l) {
  e.preventDefault(); const ul = li.parentNode, g = window; /* al reordenar el DOM se pierde la captura: se escucha en la ventana */ li.classList.add('drag');
  const mv = (ev) => { for (const o of ul.children) { if (o === li) continue; const r = o.getBoundingClientRect(), mid = r.top + r.height / 2, before = li.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_PRECEDING; if (before && ev.clientY < mid) { ul.insertBefore(li, o); break; } if (!before && ev.clientY > mid) ul.insertBefore(li, o.nextSibling); } };
  const up = () => { g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); li.classList.remove('drag'); const ids = [...ul.children].map((x) => x.dataset.id).reverse(); if (ids.join() !== S.layers.map((x) => x.id).join()) { S.layers = ids.map(layer); S.layers[0].clip = false; commit('Ordenar capas'); } };
  g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
}

onChange((what) => {
  if (!S.w || !tool) return; V.tool?.sync?.(); sweep(); renderLayers(); panel(); redraw();
  $('#undo').disabled = !canUndo() && !V.tool?.pending?.(); $('#redo').disabled = !canRedo(); if (what === 'commit' || what === 'all') plan();
});
function doUndo() { if (isBusy() || busyPointer()) return; const t = V.tool; if (t?.pending?.()) { t.discard(); changed('active'); return; } t?.discard?.(); if (!undo()) changed('active'); }
function doRedo() { if (isBusy() || busyPointer()) return; V.tool?.discard?.(); if (!redo()) changed('active'); }

// ── Fotos ────────────────────────────────────────────────────────────────────
const choose = () => { files.value = ''; files.click(); };
async function load(file) {
  let b; try { b = await createImageBitmap(file); } catch {
    b = new Image(); const u = URL.createObjectURL(file); b.src = u;
    try { await b.decode(); } catch { throw new Error(/hei[cf]/i.test(file.type + file.name) ? 'Este navegador no abre fotos HEIC. Conviértela a JPG o ábrela con Safari.' : 'No se pudo abrir «' + file.name + '». Usa JPG, PNG o WebP.'); } finally { setTimeout(() => URL.revokeObjectURL(u), 1e4); }
  }
  const w = b.naturalWidth || b.width || 1000, h = b.naturalHeight || b.height || 1000, k = fitScale(w, h, IMPORT_AREA, Math.min(MAX_SIDE, maxTexture())), c = canvas(w * k, h * k), g = cx(c); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height); b.close?.();
  if (k === 1 && file.type !== 'image/svg+xml') store.remember(c, file); return { c, small: k < 1 };
}
async function addPhotos(list, at) {
  const imgs = [...list].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|bmp|hei[cf])$/i.test(f.name)); const proj = [...list].find((f) => /\.montaje$/i.test(f.name));
  if (proj) { openProject(proj); return; } if (!imgs.length) { if (list.length) toast('Elige archivos de imagen.'); return; }
  await busy(imgs.length > 1 ? 'Abriendo fotos…' : 'Abriendo foto…', async () => {
    let n = 0, shrunk = null; const fresh = !S.w;
    for (const f of imgs) {
      let r; try { r = await load(f); } catch (e) { toast(e.message); continue; }
      const c = r.c, name = (f.name || 'Foto').replace(/\.[^.]+$/, '').slice(0, 40) || 'Foto'; if (r.small) shrunk = c;
      if (!S.w) { Object.assign(S, { w: c.width, h: c.height, bg: null, name, layers: [], active: null, sel: null }); insert(makeLayer({ name, src: c, locked: true })); resetHistory(); S.dirty = true; }
      else { const k = Math.min(S.w * .62 / c.width, S.h * .62 / c.height), o = n * Math.min(S.w, S.h) * .05, [x, y] = at || [S.w / 2, S.h / 2]; const fill = !S.layers.length; insert(makeLayer({ name, src: c, x: fill ? S.w / 2 : x + o, y: fill ? S.h / 2 : y + o, sx: fill ? Math.max(S.w / c.width, S.h / c.height) : k, sy: fill ? Math.max(S.w / c.width, S.h / c.height) : k }), S.layers.length); commit('Añadir foto'); n++; }
    }
    if (!S.w) return; if (fresh) start(); if (tool !== 'move') setTool('move');
    if (shrunk) toast(`La foto se ajustó a ${shrunk.width} × ${shrunk.height} px, el máximo para este dispositivo.`);
  });
}
function blank(w, h) { Object.assign(S, { w, h, bg: '#ffffff', name: 'montaje', layers: [], active: null, sel: null }); resetHistory(); start(); if (tool !== 'move') setTool('move'); }
function start() { document.body.classList.remove('empty'); $('#home').hidden = true; if (!tool) setTool('move'); V.fitted = true; requestAnimationFrame(() => { fit(); changed(); }); }

// ── Proyecto ─────────────────────────────────────────────────────────────────
let timer = 0;
function plan() { if (!S.dirty) return; clearTimeout(timer); timer = setTimeout(async () => { if (busyPointer() || isBusy()) { plan(); return; } await store.autosave(); if (S.dirty) plan(); }, MOBILE ? 4000 : 2000); }
addEventListener('visibilitychange', () => { if (document.hidden && S.dirty && !busyPointer()) store.autosave(); });
addEventListener('beforeunload', (e) => { if (S.dirty) e.preventDefault(); });
const openProject = (f) => busy('Abriendo proyecto…', async () => { V.tool?.leave?.(); await store.fromFile(f); S.dirty = true; start(); });
function save(blob, name) { const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }
const safe = () => S.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'montaje';

function menu() {
  const go = (f) => () => { m.close(); f(); };
  const m = dialog('Proyecto', el('div', { class: 'list' },
    btn('Empezar de nuevo', 'file-plus-2', go(async () => { const c = dialog('¿Empezar de nuevo?', note('Se cerrará el montaje actual. Si quieres conservarlo, guárdalo antes como proyecto.'), [btn('Guardar proyecto', 'save', saveProject), btn('Empezar de nuevo', 'check', () => { c.close(); location.hash = ''; S.dirty = false; sessionStorage.fresh = 1; location.reload(); }, { class: 'main' })]); })),
    btn('Guardar proyecto con capas', 'save', go(saveProject)), btn('Abrir proyecto', 'folder-open', go(() => { projectFile.value = ''; projectFile.click(); })), btn('Gestos y atajos', 'keyboard', go(help))));
}
const saveProject = () => busy('Guardando proyecto…', async () => { save(await store.toFile(), safe() + '.montaje'); toast('Proyecto guardado. Ábrelo aquí para seguir editando sus capas.'); });
function help() {
  const rows = (t, r) => [el('h3', {}, t), el('dl', {}, r.flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]))];
  dialog('Gestos y atajos', [...rows('En pantalla táctil', [['Dos dedos en cualquier otra parte', 'Mover y acercar la vista'], ['Dos dedos sobre la capa elegida', 'Escalarla y girarla'], ['Tocar la herramienta activa', 'Plegar o mostrar su panel'], ['Tocar una zona vacía o el fondo', 'Soltar la capa elegida'], ['Doble toque en el valor de un control', 'Volver al valor inicial']]),
    ...rows('Con teclado y ratón', [['Rueda', 'Acercar o alejar'], ['Espacio + arrastrar', 'Mover la vista'], ['Ctrl Z · Ctrl Mayús Z', 'Deshacer · rehacer'], ['Ctrl V', 'Pegar una imagen'], ['Ctrl J', 'Duplicar la capa'], ['Supr', 'Eliminar la capa'], ['Esc', 'Soltar la selección o la capa'], ['Flechas', 'Mover la capa (Mayús: ×10)'], ['Mayús · Alt al escalar', 'Estirar · desde el centro'], ['[ · ]', 'Tamaño del pincel'], ['0', 'Ver el lienzo completo'], ...Object.values(TOOLS).map((t) => [t.key.toUpperCase(), t.label])])]);
}

// ── Descargar ────────────────────────────────────────────────────────────────
const ex = { type: 'image/png', k: 1, q: 100 };
function exportDialog() {
  V.tool?.pending?.() && V.tool.leave?.(); if (V.tool?.pending) { V.tool.enter?.(); }
  const max = maxExport(), webp = canvas(1, 1).toDataURL('image/webp').startsWith('data:image/webp'); if (ex.k > max) ex.k = 1; ex.k = Math.min(ex.k, max);
  const body = el('div'), ext = () => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[ex.type]);
  const make = () => busy('Preparando la imagen…', async () => { const c = flatten(ex.k, { bg: S.bg || (ex.type === 'image/jpeg' ? '#ffffff' : null) }), b = await toBlob(c, ex.type, ex.q / 100); const s = `${c.width} × ${c.height} px, ${bytes(b.size)}`; c.width = c.height = 0; return { b, s }; });
  const down = async () => { const r = await make(); if (!r) return; save(r.b, `${safe()}-montaje.${ext()}`); m.close(); toast(`Imagen descargada: ${r.s}.`); };
  const share = async () => { const r = await make(); if (!r) return; const f = new File([r.b], `${safe()}-montaje.${ext()}`, { type: ex.type }), go = () => navigator.share({ files: [f] }).then(() => m.close()).catch((e) => { if (e.name === 'NotAllowedError') toast('La imagen está lista.', ['Compartir', go]); }); go(); };
  const draw = () => {
    const w = Math.round(S.w * ex.k), h = Math.round(S.h * ex.k), sizes = [[.5, '½×'], [1, 'Original'], [2, '2×'], [4, '4×']].filter(([k]) => k <= max * 1.0001);
    const num = el('input', { type: 'number', min: 16, max: Math.floor(S.w * max), value: w, inputMode: 'numeric', 'aria-label': 'Ancho en píxeles', onchange: (e) => { ex.k = Math.min(max, Math.max(16, +e.target.value || S.w) / S.w); draw(); } });
    body.replaceChildren(el('div', { class: 'sub' }, 'Formato'), chips([['image/png', 'PNG'], ['image/jpeg', 'JPG'], ...(webp ? [['image/webp', 'WebP']] : [])], ex.type, (v) => { ex.type = v; draw(); }, 'Formato'),
      note(ex.type === 'image/png' ? 'Sin pérdida y con transparencia.' : ex.type === 'image/jpeg' ? 'Pesa menos. Las zonas transparentes salen en blanco.' : 'Pesa poco y conserva la transparencia.'),
      el('div', { class: 'sub' }, 'Tamaño'), chips(sizes, ex.k, (v) => { ex.k = v; draw(); }, 'Tamaño'), el('div', { class: 'dims' }, num, el('span', {}, `× ${h} px`)), ex.type !== 'image/png' ? slider('Calidad', { min: 60, value: ex.q, def: 100, fmt: (v) => Math.round(v) + ' %', input: (v) => { ex.q = v; } }) : '');
  };
  draw(); const canShare = navigator.canShare?.({ files: [new File(['x'], 'x.png', { type: 'image/png' })] });
  const m = dialog('Descargar', body, [canShare ? btn('Compartir', 'share-2', share) : '', btn('Descargar', 'download', down, { class: 'main' })]);
}

// ── Cuentagotas ──────────────────────────────────────────────────────────────
setPicker((cb) => {
  const prev = V.tool; toast('Toca un punto de la imagen para tomar su color.'); $('#stage').classList.add('pick'); let c = null;
  const end = () => { if (V.tool === t) V.tool = prev; $('#stage').classList.remove('pick'); };
  const t = { down(p) { c = sample(p.x, p.y); }, move(p) { c = sample(p.x, p.y) || c; }, up() { end(); if (c) cb(c); }, cancel: end, leave() { end(); prev.leave?.(); } }; V.tool = t;
});

// ── Arranque ─────────────────────────────────────────────────────────────────
async function inkFor() { const [x, y] = toDoc(V.w / 2, V.h / 2), c = flatten(Math.min(1, 200 / S.w)), g = cx(c), k = c.width / S.w, w = Math.max(4, c.width * .3) | 0, d = g.getImageData(Math.max(0, x * k - w / 2) | 0, Math.max(0, y * k - 10) | 0, w, 20).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i + 3] ? (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) : 235; return s / (d.length / 4) > 140 ? '#111111' : '#ffffff'; }
Object.assign(app, { setTool, panel, addPhotos, undo: doUndo, addText: async () => addText(await inkFor()) });
initView($('#stage'), $('#view'), $('#over'));
$('#tools').append(...Object.entries(TOOLS).map(([id, t]) => { const b = el('button', { type: 'button', 'aria-pressed': 'false', title: `${t.label} (${t.key.toUpperCase()})`, onclick: () => setTool(id) }, el('span', { class: 'ic', html: icon(t.icon) }), el('span', {}, t.label)); b.dataset.tool = id; return b; }));
for (const e of document.querySelectorAll('[data-icon]')) e.insertAdjacentHTML('afterbegin', `<span class="ic">${icon(e.dataset.icon)}</span>`);
$('#menu').onclick = menu; $('#undo').onclick = doUndo; $('#redo').onclick = doRedo; $('#export').onclick = exportDialog; $('#add').onclick = choose; $('#pick').onclick = choose; $('#fit').onclick = fit; $('#zin').onclick = () => zoomBy(1.4); $('#zout').onclick = () => zoomBy(1 / 1.4);
$('#layers-btn').onclick = () => { document.body.classList.toggle('layers-open'); }; $('#layers-close').onclick = () => document.body.classList.remove('layers-open');
$('#open-project').onclick = () => projectFile.click(); files.onchange = () => addPhotos(files.files); projectFile.onchange = () => projectFile.files[0] && openProject(projectFile.files[0]);
$('#blank').append(...SIZES.map(([t, w, h]) => { const k = 34 / Math.max(w, h); return el('button', { type: 'button', onclick: () => blank(w, h) }, el('i', { style: `width:${w * k}px;height:${h * k}px` }), t); }));
$('#undo').disabled = $('#redo').disabled = true;

addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); const r = $('#stage').getBoundingClientRect(); if (e.dataTransfer.files.length) addPhotos(e.dataTransfer.files, S.w ? toDoc(e.clientX - r.left, e.clientY - r.top).map((v, i) => Math.min(i ? S.h : S.w, Math.max(0, v))) : null); });
addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addPhotos(f); } });
addEventListener('keyup', (e) => { if (e.code === 'Space') holdSpace(false); });
let nudge = 0;
addEventListener('keydown', (e) => {
  if (!S.w || document.querySelector('dialog[open]') || isBusy()) return; const t = e.target, typing = t.matches?.('textarea,input:not([type=range]):not([type=checkbox])'), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (typing) return;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; } if (mod && k === 'y') { e.preventDefault(); doRedo(); return; }
  const l = active(); if (mod && k === 'j') { e.preventDefault(); if (l) duplicate(l); return; } if (mod && k === 's') { e.preventDefault(); exportDialog(); return; } if (mod || e.altKey) return;
  if (e.code === 'Space' && !t.matches?.('button,input')) { e.preventDefault(); holdSpace(true); return; }
  if (e.key.startsWith('Arrow') && l && !l.locked && !t.matches?.('input')) { e.preventDefault(); const n = e.shiftKey ? 10 : 1; l.x += (k === 'arrowright') * n - (k === 'arrowleft') * n; l.y += (k === 'arrowdown') * n - (k === 'arrowup') * n; redraw(); clearTimeout(nudge); nudge = setTimeout(() => commit('Mover'), 400); return; }
  if ((k === 'delete' || k === 'backspace') && l) { e.preventDefault(); if (l.locked) toast('La capa está bloqueada. Desbloquéala para eliminarla.'); else remove(l); return; }
  if (k === 'escape') { if (S.sel) dropSel(); else if (l) { S.active = null; changed('active'); } return; }
  if (k === '0') { fit(); return; } if (k === '+' || k === '=') { zoomBy(1.25); return; } if (k === '-') { zoomBy(.8); return; }
  const b = brushSize(tool); if (b && (k === '[' || k === ']')) { b.size = Math.min(240, Math.max(1, b.size * (k === ']' ? 1.15 : .87))); panel(); redraw(); return; }
  for (const [id, x] of Object.entries(TOOLS)) if (x.key === k && id !== tool) { setTool(id); return; }
});

if (sessionStorage.fresh) delete sessionStorage.fresh;
else store.saved().then((d) => { if (!d || S.w) return; const b = $('#resume'); b.hidden = false; b.onclick = () => busy('Recuperando tu montaje…', async () => { await store.resume(d); start(); if (tool !== 'move') setTool('move'); }); });
document.fonts.load('600 14px Archivo');
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__m = { S, V, TOOLS, toDoc, doUndo, doRedo, flatten, store, maxExport };
