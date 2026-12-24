import { inpaint } from './inpaint-core.js';
onmessage = ({ data: { rgba, w, h, hole, seed } }) => {
  const out = inpaint(rgba, w, h, hole, (p) => postMessage({ progress: p }), seed);
  postMessage({ done: true, rgba: out }, out ? [out.buffer] : []);
};
