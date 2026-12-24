const ua = navigator.userAgent;
export const IOS = /iP(hone|ad|od)/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
export const MOBILE = IOS || /Android/.test(ua);
/** Límite de área por lienzo. iOS no pasa de 16,7 MP. */
export const MAX_AREA = IOS ? 16.7e6 : MOBILE ? 5e7 : 1.2e8;
export const MAX_SIDE = IOS ? 8192 : 16000;

/** Área máxima de cada foto al abrirla, para no agotar la memoria. */
export const IMPORT_AREA = IOS ? 16.7e6 : MOBILE ? 2.6e7 : 6.5e7;

export function canvas(w, h, opts) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  c.getContext('2d', opts);
  return c;
}
export const cx = (c) => c.getContext('2d');
export function copy(src, w = src.width, h = src.height) {
  const c = canvas(w, h), g = cx(c); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height); return c;
}
export function fitScale(w, h, area = MAX_AREA, side = MAX_SIDE) { return Math.min(1, side / Math.max(w, h), Math.sqrt(area / (w * h))); }
export const toBlob = (c, type, q) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('El navegador no pudo crear la imagen'))), type, q));
export const uid = () => Math.random().toString(36).slice(2, 10);

export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k in e && !k.includes('-') && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((k) => k != null && k !== false));
  return e;
}
export function bytes(n) { return n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.round(n / 1e3) + ' KB'; }
