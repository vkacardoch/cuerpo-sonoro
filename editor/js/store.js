// Guardado: automático en el navegador (IndexedDB) y como archivo .montaje.
import { S, resetHistory, makeLayer } from './doc.js';
import { canvas, cx, toBlob, uid } from './util.js';
import { ver } from './versions.js';
import { rasterVector, loadFont } from './vector.js';

const assets = new WeakMap(); // lienzo → { id, v, blob }
/** Reutiliza el archivo original si los píxeles no han cambiado. */
export const remember = (c, blob) => assets.set(c, { id: uid(), v: ver(c), blob });
async function asset(c) {
  let a = assets.get(c); const v = ver(c);
  if (!a || a.v !== v) { a = { id: uid(), v, blob: await toBlob(c, 'image/png') }; assets.set(c, a); }
  return a;
}
async function pack() {
  const blobs = new Map(), use = async (c) => { if (!c) return null; const a = await asset(c); blobs.set(a.id, a.blob); return a.id; };
  const layers = []; const live = [...S.layers], head = { v: 1, w: S.w, h: S.h, bg: S.bg, active: S.active, name: S.name };
  for (const l of live) layers.push({ ...l, src: l.data ? null : await use(l.src), mask: await use(l.mask) });
  return { json: { ...head, layers }, blobs };
}
async function decode(blob) {
  let b; try { b = await createImageBitmap(blob); } catch { b = new Image(); b.src = URL.createObjectURL(blob); await b.decode(); URL.revokeObjectURL(b.src); }
  const c = canvas(b.width, b.height); cx(c).drawImage(b, 0, 0); b.close?.(); return c;
}
async function unpack(json, get) {
  const memo = new Map(), load = async (id) => { if (!id) return null; if (!memo.has(id)) { const blob = await get(id), c = await decode(blob); assets.set(c, { id, v: ver(c), blob }); memo.set(id, c); } return memo.get(id); };
  const layers = [];
  for (const l of json.layers) {
    const n = makeLayer({ ...l, src: await load(l.src), mask: await load(l.mask) });
    if (n.data) { if (n.data.font) await loadFont(n.data.font); n.src = rasterVector(n.kind, n.data).c; }
    if (n.src) layers.push(n);
  }
  Object.assign(S, { w: json.w, h: json.h, bg: json.bg, name: json.name || 'montaje', layers, active: json.active, sel: null }); resetHistory();
}

let dbp = null;
const db = () => dbp ??= new Promise((ok, no) => { const r = indexedDB.open('montaje', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const kv = async (mode) => (await db()).transaction('kv', mode).objectStore('kv');

let saving = false;
export async function autosave() {
  if (saving || !S.w) return; saving = true; S.dirty = false;
  try {
    const { json, blobs } = await pack(), have = new Set(await req((await kv('readonly')).getAllKeys()));
    const st = await kv('readwrite');
    for (const [id, b] of blobs) if (!have.has('a:' + id)) st.put(b, 'a:' + id);
    for (const k of have) if (k.startsWith('a:') && !blobs.has(k.slice(2))) st.delete(k);
    st.put({ json, date: Date.now() }, 'doc');
    await new Promise((ok, no) => { st.transaction.oncomplete = ok; st.transaction.onerror = st.transaction.onabort = () => no(st.transaction.error); });
  } catch (e) { S.dirty = true; console.warn('No se pudo guardar', e); return false; } finally { saving = false; }
  return true;
}
export async function saved() { try { return await req((await kv('readonly')).get('doc')); } catch { return null; } }
export async function resume(d) { const st = await kv('readonly'); const ids = new Set(d.json.layers.flatMap((l) => [l.src, l.mask]).filter(Boolean)), got = new Map(); await Promise.all([...ids].map(async (id) => got.set(id, await req(st.get('a:' + id))))); await unpack(d.json, (id) => got.get(id)); }

// Archivo: «MNTJ» + longitud del índice + índice JSON + imágenes seguidas.
export async function toFile() {
  const { json, blobs } = await pack(), idx = [...blobs].map(([id, b]) => ({ id, size: b.size, type: b.type })), head = new TextEncoder().encode(JSON.stringify({ json, idx })), n = new Uint8Array(8);
  n.set([77, 78, 84, 74]); new DataView(n.buffer).setUint32(4, head.length, true); return new Blob([n, head, ...blobs.values()], { type: 'application/octet-stream' });
}
export async function fromFile(f) {
  const h = new Uint8Array(await f.slice(0, 8).arrayBuffer()); if (h.length < 8 || String.fromCharCode(...h.slice(0, 4)) !== 'MNTJ') throw new Error('Ese archivo no es un proyecto de Montaje.');
  const len = new DataView(h.buffer).getUint32(4, true), { json, idx } = JSON.parse(await f.slice(8, 8 + len).text()); let o = 8 + len; const m = new Map();
  for (const { id, size, type } of idx) { m.set(id, f.slice(o, o + size, type)); o += size; } await unpack(json, (id) => m.get(id));
}
