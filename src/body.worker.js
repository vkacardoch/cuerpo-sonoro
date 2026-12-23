// Worker clásico (no módulo): el cargador WASM de MediaPipe necesita importScripts.
let engine = null, core = null;
onmessage = async ({ data: d }) => {
  try {
    if (d.type === 'init') {
      core = await import(new URL('src/body-core.js', d.base).href);
      engine = new core.BodyEngine(await core.loadSegmenter(d.base));
      postMessage({ type: 'ready' });
    } else if (d.type === 'frame') {
      let r = null;
      try { r = engine.run(d.img, d.now); } finally { d.img.close(); }
      postMessage({ type: 'body', res: r, gen: d.gen }, r?.field ? [r.field.buffer] : []);
    } else engine?.command(d.type);
  } catch (e) { postMessage({ type: d.type === 'init' ? 'fail' : 'error', message: String(e?.message || e), gen: d.gen }); }
};
