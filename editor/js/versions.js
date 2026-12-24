// Versión de cada lienzo: sube al cambiar sus píxeles y así se invalidan las copias derivadas.
const V = new WeakMap();
export const ver = (c) => V.get(c) || 0;
export const bump = (c) => V.set(c, ver(c) + 1);
