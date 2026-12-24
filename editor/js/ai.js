// Recorte automático en el dispositivo (MediaPipe). Los modelos se cargan solo al usarlos.
import { guidedRefine } from './pixels.js';

const ROOT = new URL('../../', import.meta.url).href;
let visionP = null, objectP = null, personP = null;

function vision() {
  return visionP ??= import(ROOT + 'lib/vision_bundle.mjs').then(async (m) => ({
    m, files: await m.FilesetResolver.forVisionTasks(ROOT + 'wasm'),
  })).catch((e) => { visionP = null; throw e; });
}

async function bytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('No se pudo descargar el modelo (' + r.status + ')');
  return new Uint8Array(await r.arrayBuffer());
}

function objectModel() {
  return objectP ??= (async () => {
    const [{ m, files }, buf] = await Promise.all([vision(), bytes(new URL('../models/magic_touch.tflite', import.meta.url))]);
    return m.InteractiveSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: buf, delegate: 'CPU' }, outputConfidenceMasks: true, outputCategoryMask: false,
    });
  })().catch((e) => { objectP = null; throw e; });
}

function personModel() {
  return personP ??= (async () => {
    const [{ m, files }, mod] = await Promise.all([vision(), import(ROOT + 'models/selfie_segmenter.js')]);
    const buf = Uint8Array.from(atob(mod.default), (c) => c.charCodeAt(0));
    return m.ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: buf, delegate: 'CPU' }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
    });
  })().catch((e) => { personP = null; throw e; });
}

export const preload = (kind) => (kind === 'person' ? personModel() : objectModel()).catch(() => {});

function readMask(masks, pick) {
  const m = masks[pick(masks.length)];
  return { data: Float32Array.from(m.getAsFloat32Array()), w: m.width, h: m.height };
}

/** Devuelve { data: Float32Array 0..1, w, h } del tamaño de `proxy` (canvas opaco). */
export async function segmentObject(proxy, u, v) {
  const seg = await objectModel();
  let out;
  seg.segment(proxy, { keypoint: { x: u, y: v } }, (r) => { out = readMask(r.confidenceMasks, (n) => n - 1); });
  return guidedRefine(proxy, out);
}

export async function segmentPerson(proxy) {
  const seg = await personModel();
  let out;
  seg.segment(proxy, (r) => { out = readMask(r.confidenceMasks, (n) => n - 1); });
  return guidedRefine(proxy, out);
}
