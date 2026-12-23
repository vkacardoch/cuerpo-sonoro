import { Ear, Analyzer, History, idle } from './audio.js';
import { Body, Figure } from './body.js';
import { oklch } from './body-core.js';
import { Renderer, Quality } from './renderer.js';
import { SCENES } from './shaders.js';

const $ = id => document.getElementById(id), video = $('bg'), canvas = $('c');
const NOTES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, coarse = matchMedia('(pointer:coarse)').matches;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), ease = (dt, tau) => 1 - Math.exp(-dt / tau);
const BRAND = 35;                                     // tono OKLCH del naranja original

const S = { scene: 0, next: -1, front: 0, auto: true, sens: 1, video: 0, src: 'intro', mirror: false, facing: 'user', hue: null, since: 0, sinceTicks: 0 };
const flow = { travel: 0, spin: 0, drift: 0, zoom: 0 }, view = { x: 0, y: 0, r: .35, motion: 0, hue: BRAND, sides: 4, target: 4, quiet: 1, mix: 0 };
const eco = { layer: 0, frac: 0, step: .25, acc: 0, capture: false };
const hist = new History(), figure = new Figure(), quality = new Quality(), rest = new Analyzer(48000, 2048).out;
let ear = null, feat = null, renderer = null, sound = rest, figT = 0, bodyAt = -1e9;

const body = new Body(video, r => {
  if (S.src === 'intro' || usesFigure()) return;
  feat = r.feat; bodyAt = performance.now(); if (r.field) renderer?.body(r.field, r.gw, r.gh); if ('hue' in r) S.hue = r.hue;
});
const usesFigure = () => S.src === 'intro' || S.src === 'mic' || (S.src === 'file' && !video.videoWidth);

/* ---------- cuadro ---------- */
function size() {
  const w = innerWidth, h = innerHeight, d = Math.min(devicePixelRatio || 1, coarse ? 1.75 : 2), cap = Math.sqrt((coarse ? 1.5e6 : 2.6e6) / (w * h));
  const k = Math.min(d, cap) * quality.scale; renderer.resize(Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k)));
}
let last = 0;
function frame(ms) {
  requestAnimationFrame(frame);
  if (!renderer) return;
  const real = ms - last, dt = clamp(real / 1000, .001, .1), t = ms / 1000; last = ms;
  if (quality.push(real)) size();

  // sonido (en silencio, la señal se funde con una respiración propia)
  const listening = ear && S.src !== 'intro';
  if (listening) sound = ear.read(t, dt, S.sens); else sound = idle(t, rest);
  const a = sound; view.quiet += ((listening ? 1 - a.gate : 0) - view.quiet) * ease(dt, 1.2);
  const breath = .5 + .5 * Math.sin(t * .75), hush = view.quiet * (.1 + .16 * breath);
  hist.push({ bands: listening ? a.bands.map(v => Math.max(v, hush)) : a.bands, level: Math.max(a.level, hush), kick: a.kick * (calm ? .5 : 1) }, dt);

  // cuerpo
  if (usesFigure()) {
    if (ms - figT > 30) {
      const wide = innerWidth > innerHeight * 1.05, place = S.src !== 'intro' ? { x: .5, y: .5, s: .72 } : wide ? { x: .7, y: .5, s: .7 } : { x: .5, y: .29, s: .4 };
      const r = figure.make(innerWidth / innerHeight, Math.min(.1, (ms - figT) / 1000), a, place); figT = ms; feat = r.feat; renderer.body(r.field, r.gw, r.gh);
    }
  } else body.tick(ms);
  if (!feat) return;

  // encuadre tipo "cover": de unidades de pantalla a uv de video
  const fig = usesFigure(), W = innerWidth, H = innerHeight, short = Math.min(W, H);
  const vw = fig ? W : video.videoWidth || W, vh = fig ? H : video.videoHeight || H, cover = Math.max(W / vw, H / vh), dw = vw * cover / short, dh = vh * cover / short, sx = S.mirror && !fig ? -1 : 1;
  const uv2p = (u, v) => [(u - .5) * dw * sx, (.5 - v) * dh], [cx, cy] = uv2p(feat.cx, feat.cy), r = clamp((feat.y1 - feat.y0) * dh * .4, .14, .44), k = ease(dt, .14);
  view.x += (cx - view.x) * k; view.y += (cy - view.y) * k; view.r += (r - view.r) * ease(dt, .25); view.motion += (feat.motion - view.motion) * ease(dt, .2);

  // fases: el pulso empuja, nunca salta
  const v = calm ? .45 : 1, push = .55 + 1.1 * a.pulse;
  flow.travel += dt * v * (.4 + 1.7 * a.level) * push;
  flow.spin += dt * v * (.035 + .16 * a.mid + .1 * view.motion) * push;
  flow.drift += dt * v * (.16 + .6 * a.mid + .35 * a.pulse * a.level);
  flow.zoom += dt * v * (.2 + .95 * a.level) * push;
  if (a.voice > .45 && a.note >= 0) view.target = 3 + Math.round(a.pitch * 6); else if (a.tick && a.conf > .35 && a.ticks % 16 === 0) view.target = 3 + (view.target - 1) % 5;
  view.sides += (view.target - view.sides) * ease(dt, .5);

  // color: la ropa da el tono base, la nota cantada lo inclina
  const hueT = (S.hue ?? BRAND) + (a.note >= 0 ? (a.note / 11 - .5) * 50 * a.voice : 0);
  view.hue += (((hueT - view.hue) % 360 + 540) % 360 - 180) * ease(dt, .8);
  const acc = oklch(.7, .2, view.hue), acc2 = oklch(.62, .2, view.hue - 30);

  // ecos: se capturan en subdivisiones del pulso
  const step = a.conf > .3 ? a.period / 2 : .28; eco.step += (step - eco.step) * ease(dt, .6); eco.acc += dt; eco.capture = false;
  if (eco.acc >= eco.step) { eco.acc = Math.min(eco.acc - eco.step, eco.step); eco.layer = (eco.layer + 1) % 16; eco.capture = true; }
  eco.frac = eco.acc / eco.step;

  // cambio de escena: una onda que sale del cuerpo
  if (S.next >= 0) { S.front += dt * (.35 + Math.max(0, S.front) * 1.1); if (S.front > 2.4) { S.scene = S.next; S.next = -1; } }
  else if (S.auto && listening) {
    const beats = a.conf > .35 && a.ticks - S.sinceTicks >= 48 && a.tick;
    if ((beats && ms - S.since > 16000) || ms - S.since > 45000) go((S.scene + 1) % SCENES.length);
  }

  const showVid = !fig && S.video > 0 && video.readyState >= 2; view.mix += ((showVid ? S.video : 0) - view.mix) * ease(dt, .3);
  renderer.frame({
    dt, scene: S.scene, next: S.next, front: S.front, glow: .5 * Math.exp(-Math.max(0, S.front) * 1.2), hist, eco, tail: .32 + .5 * view.quiet + .25 * a.mid,
    video: showVid ? video : null, mix: [.2 + .1 * a.level, .1 + .16 * a.kick * (calm ? .4 : 1), view.mix < .01 ? 0 : view.mix], dim: S.src === 'intro' ? .8 : 1,
    uniforms: {
      uMap: [sx / dw, -1 / dh, .5, .5], uSd: Math.max(dw, dh), uHead: hist.head, uT: t % 1000, uW: Math.max(.55, renderer.w > renderer.h ? renderer.h / 1050 : renderer.w / 760), uC: [view.x, view.y, view.r],
      uA: [a.bass, a.mid, a.high, Math.max(a.level, hush)], uB: [a.kick * (calm ? .5 : 1), a.snap, a.pulse, breath], uV: [a.voice, a.pitch, view.motion, clamp(view.sides, 3, 9)],
      uF: [flow.travel % 1000, flow.spin % (Math.PI * 2), flow.drift, flow.zoom % 1000], uInk: [.953, .945, .918], uAcc: acc, uAcc2: acc2,
    },
  });
  if (ms - (frame.hud || 0) > 180 && S.src !== 'intro') { frame.hud = ms; hud(a, acc, acc2); }
}

/* ---------- interfaz ---------- */
const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(' ')})`, text = (id, s) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };
function hud(a, acc, acc2) {
  const root = document.documentElement.style; root.setProperty('--acc', css(acc)); root.setProperty('--acc2', css(acc2));
  [a.bass, a.mid, a.high].forEach((v, i) => { $('lv').children[i].style.transform = `scaleY(${.08 + .92 * clamp(v)})`; });
  text('note', a.note >= 0 && a.voice > .3 ? NOTES[a.note] : a.conf > .4 ? `${Math.round(a.bpm)}` : '–'); text('unit', a.note >= 0 && a.voice > .3 ? 'nota' : a.conf > .4 ? 'bpm' : '');
  let s = '';
  if (!ear.running) s = 'Audio en pausa: toca la pantalla';
  else if (ear.micSilent) s = 'No llega sonido del micrófono';
  else if (!usesFigure() && body.kind === 'simple' && !body.engine.bg) s = 'Sal del cuadro y toca “Capturar fondo”';
  else if (!usesFigure() && performance.now() - bodyAt < 2000 && !feat.has) s = 'Entra al cuadro';
  text('feat', s);
}
function go(i) {
  if (i === S.scene && S.next < 0) return;
  if (S.next >= 0) S.scene = S.next;                  // cambio en medio de otro: se parte del más nuevo
  if (i === S.scene) S.next = -1; else { S.next = i; S.front = -.12; }
  S.since = performance.now(); S.sinceTicks = sound.ticks || 0;
  text('mode', SCENES[i].name); for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.i == i);
}
const current = () => (S.next >= 0 ? S.next : S.scene);
const setAuto = v => { S.auto = v; S.since = performance.now(); $('auto').setAttribute('aria-pressed', v); };
function toast(t, ms = 2600) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), ms); }

// los controles se esconden solos para dejar la imagen limpia
let hideT; const showUI = on => { document.body.classList.toggle('hide', !on); clearTimeout(hideT); if (on && S.src !== 'intro') hideT = setTimeout(() => { if ($('bar').matches(':focus-within,:hover') && !coarse) showUI(true); else showUI(false); }, 6000); };
$('bar').addEventListener('pointerdown', () => showUI(true)); $('bar').addEventListener('input', () => showUI(true));
let mx = 0; addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && Math.abs(e.clientX + e.clientY - mx) > 6) { mx = e.clientX + e.clientY; if (S.src !== 'intro') showUI(true); } });

$('modes').innerHTML = SCENES.map((s, i) => `<button data-i="${i}" aria-pressed="${i === 0}">${s.name}</button>`).join('');
$('modes').onclick = e => { const b = e.target.closest('button'); if (b) { go(+b.dataset.i); setAuto(false); } };
$('auto').onclick = () => setAuto(!S.auto);
$('sens').oninput = e => { S.sens = +e.target.value; };
$('bgb').onclick = () => { const st = [0, .55, 1]; S.video = st[(st.indexOf(S.video) + 1) % 3]; $('bgb').setAttribute('aria-pressed', S.video > 0); };
$('fs').onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { toast('Esta vista no permite pantalla completa'); } };
$('calib').onclick = () => { body.send('background'); toast('Fondo capturado: ahora entra al cuadro'); };
$('cam').onclick = async () => {
  S.facing = S.facing === 'user' ? 'environment' : 'user';
  try { await startCamera(); } catch { S.facing = S.facing === 'user' ? 'environment' : 'user'; toast('No se pudo cambiar de cámara'); try { await startCamera(); } catch { useFigure(); } }
};
let tap = 0;
canvas.addEventListener('click', () => { if (tap) { clearTimeout(tap); tap = 0; go((current() + 1) % SCENES.length); } else tap = setTimeout(() => { tap = 0; showUI(document.body.classList.contains('hide')); }, 260); });
addEventListener('keydown', e => {
  if (S.src === 'intro' || e.ctrlKey || e.metaKey || e.altKey || e.target.type === 'range') return;
  const n = +e.key, k = e.key.toLowerCase(), N = SCENES.length;
  if (n >= 1 && n <= N) { go(n - 1); setAuto(false); } else if (k === 'arrowright') go((current() + 1) % N); else if (k === 'arrowleft') go((current() + N - 1) % N);
  else if (k === 'h') showUI(document.body.classList.contains('hide')); else if (k === 'a') $('auto').click(); else if (k === 'f') $('fs').click(); else if (k === 'v') $('bgb').click();
});

/* ---------- entradas ---------- */
const msg = t => text('msg', t);
let camStream = null;
async function startCamera() {
  camStream?.getTracks().forEach(t => t.stop());
  camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: S.facing, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30 } }, audio: false });
  video.srcObject = camStream; video.muted = true; await video.play();
  S.mirror = S.facing === 'user'; body.send('reset');
}
function useFigure() { S.src = 'mic'; S.hue = null; toast('Sin cámara: una figura baila con el sonido', 4200); }
async function prepare() {
  msg('Cargando el detector de silueta…');
  if (await body.load(document.baseURI) === 'simple') { $('calib').hidden = false; toast('Modo simple: sal del cuadro y toca “Capturar fondo”', 5000); }
}
let lock = null; const wake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.src !== 'intro') { wake(); ear?.resume(); } });
function begin(src) {
  S.src = src; S.since = performance.now(); figT = performance.now(); if (src === 'live') feat = null;
  document.body.classList.remove('intro'); $('start').inert = true; for (const id of ['cam', 'bgb']) $(id).hidden = src === 'mic' || (id === 'cam' && src !== 'live') || (src === 'file' && !video.videoWidth);
  showUI(true); wake();
}
let busy = false;
const once = fn => async e => { if (busy) return; busy = true; try { await fn(e); } catch (err) { console.warn(err); msg('Algo falló al empezar. Recarga e inténtalo de nuevo.'); } finally { busy = false; } };
$('live').onclick = once(async () => {
  ear ||= new Ear(); ear.resume();
  if (!navigator.mediaDevices?.getUserMedia) return msg('Este navegador no da acceso al micrófono aquí. Usa “Elegir video o canción”.');
  msg('Pidiendo permiso de micrófono y cámara…');
  try { await ear.openMic(); } catch (e) { console.warn(e); return msg('No hubo acceso al micrófono. Dale permiso en el navegador o usa “Elegir video o canción”.'); }
  let cam = true; try { await startCamera(); } catch (e) { console.warn(e); cam = false; }
  if (cam) { await prepare(); begin('live'); } else { begin('mic'); useFigure(); }
});
$('file').onchange = once(async e => {
  const f = e.target.files[0]; if (!f) return;
  ear ||= new Ear(); ear.resume(); camStream?.getTracks().forEach(t => t.stop()); video.srcObject = null;
  if (video.src) URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(f); video.loop = true; video.muted = false; S.mirror = false;
  msg('Abriendo el archivo…');
  try { await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = () => no(video.error); }); } catch { return msg('Este navegador no puede leer ese archivo. Prueba con MP4 o MP3.'); }
  body.send('reset'); if (video.videoWidth) await prepare();
  $('play').hidden = false; $('live').hidden = true; msg('Listo.'); $('play').focus();
});
$('play').onclick = once(async () => {
  ear.openMedia(video); ear.resume();
  try { await video.play(); } catch { return msg('No se pudo reproducir el archivo'); }
  begin('file');
});
setInterval(() => { if (S.src === 'live' || S.src === 'mic') ear.watch().catch(console.warn); }, 1000);
document.addEventListener('pointerdown', () => ear?.resume(), true);

/* ---------- arranque ---------- */
function boot() { renderer = new Renderer(canvas); size(); }
try {
  boot(); addEventListener('resize', size);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); renderer = null; });
  canvas.addEventListener('webglcontextrestored', () => { boot(); hist.dirty = true; });
  requestAnimationFrame(frame);
} catch (e) { console.warn(e); $('live').disabled = true; $('pick').hidden = true; msg('Tu navegador no tiene WebGL2, que estas visuales necesitan. Prueba con Chrome, Edge, Firefox o Safari al día.'); }
const params = new URLSearchParams(location.search), q = +params.get('escena'), fixed = +params.get('calidad');
if (fixed > 0) { quality.scale = clamp(fixed, .3, 1); quality.locked = true; if (renderer) size(); }
 if (q >= 1 && q <= SCENES.length) { S.scene = q - 1; text('mode', SCENES[q - 1].name); setAuto(false); for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.i == q - 1); }
