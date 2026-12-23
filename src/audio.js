// Escucha: convierte el sonido en señales musicales estables.
// `Analyzer` es puro (sin Web Audio) para poder probarlo en Node; `Ear` lo conecta al navegador.

export const BANDS = 32;
export const HIST_RATE = 60;   // columnas de historia por segundo
export const HIST_LEN = 256;   // ~4.2 s de memoria

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
// seguidor exponencial independiente de los fps (tiempos en segundos)
const follow = (cur, v, dt, up, down) => cur + (v - cur) * (1 - Math.exp(-dt / (v > cur ? up : down)));

/* Detector de golpes: umbral adaptativo sobre el flujo espectral de una zona */
class Onset {
  constructor(refractory, floor) { this.ref = refractory; this.floor = floor; this.mean = 0; this.dev = 0; this.last = -9; }
  push(x, now, dt, sens) {
    const hit = x > this.mean + this.dev * 2 / sens + this.floor / sens && now - this.last > this.ref;
    const strength = hit ? clamp((x - this.mean) / (this.dev * 4 + this.floor * 2)) : 0;
    const k = 1 - Math.exp(-dt / 0.9);
    this.mean += (x - this.mean) * k;
    this.dev += (Math.abs(x - this.mean) - this.dev) * k;
    if (hit) this.last = now;
    return strength;
  }
}

/* Tempo: autocorrelación de la curva de ataques + reloj de fase que se corrige suavemente */
class Tempo {
  constructor() {
    this.N = 512; this.rate = 60;
    this.env = new Float32Array(this.N); this.lin = new Float32Array(this.N); this.acf = new Float32Array(200);
    this.head = 0; this.count = 0; this.clock = null; this.acc = 0;
    this.period = 0.5; this.conf = 0; this.phase = 0; this.next = 0;
  }
  push(x, now, dt) {
    if (this.clock === null) this.clock = now;
    this.acc = Math.max(this.acc, x);
    if (now - this.clock > 1) this.clock = now - 1;
    let wrote = false;
    while (this.clock + 1 / this.rate <= now) {
      this.clock += 1 / this.rate; this.head = (this.head + 1) % this.N; this.env[this.head] = this.acc; this.count++; wrote = true;
    }
    if (wrote) this.acc = 0;
    if (now >= this.next && this.count > 180) { this.next = now + 0.4; this.estimate(now); }
    this.phase += dt / this.period;
    let tick = false;
    if (this.phase >= 1) { this.phase -= Math.floor(this.phase); tick = true; }
    return tick;
  }
  estimate(now) {
    const { N, env, lin, acf, rate } = this, n = Math.min(this.count, N);
    let mean = 0;
    for (let i = 0; i < n; i++) { lin[i] = env[(this.head - n + 1 + i + N * 2) % N]; mean += lin[i]; }
    mean /= n;
    for (let i = 0; i < n; i++) lin[i] -= mean;
    for (let L = 0; L < 200; L++) { let s = 0; for (let i = L; i < n; i++) s += lin[i] * lin[i - L]; acf[L] = s / Math.max(1, n - L); }
    const zero = acf[0];
    if (zero < 1e-7) { this.conf *= 0.7; return; }
    const at = L => { const i = L | 0, f = L - i; return i + 1 < 200 ? acf[i] * (1 - f) + acf[i + 1] * f : 0; };
    let best = -1, bp = 0;
    for (let L = 20; L <= 60; L += 0.25) {                       // 180 a 60 bpm
      const prior = Math.exp(-0.5 * (Math.log2(rate * 60 / L / 115) / 0.75) ** 2);
      let near = 0;                                              // favorece al tempo ya establecido
      if (this.conf > 0.25) near = 0.15 * Math.exp(-(((L / rate - this.period) / 0.02) ** 2));
      const s = (at(L) + 0.6 * at(L * 2) + 0.4 * at(L * 3)) / zero * prior + near;
      if (s > best) { best = s; bp = L; }
    }
    const conf = clamp(((at(bp) + at(bp * 2)) / (2 * zero) - 0.1) / 0.45);
    this.conf += (conf - this.conf) * 0.35;
    if (conf < 0.12) return;
    const p = bp / rate, jump = Math.abs(p - this.period) / this.period > 0.06;
    this.period = jump ? p : this.period + (p - this.period) * 0.35;
    // fase: se pliega la curva sobre el periodo y se busca dónde caen los golpes
    let re = 0, im = 0;
    const span = Math.min(n, Math.round(this.period * rate * 8));
    for (let i = n - span; i < n; i++) {
      const v = Math.max(0, lin[i]), a = 2 * Math.PI * (n - 1 - i) / rate / this.period;
      re += v * Math.cos(a); im += v * Math.sin(a);
    }
    const target = ((Math.atan2(im, re) / (2 * Math.PI) + (now - this.clock) / this.period) % 1 + 1) % 1;
    const err = ((target - this.phase + 1.5) % 1) - 0.5;
    this.phase += err * (jump ? 1 : 0.4);
    if (this.phase < 0) this.phase += 1;
  }
}

/* Altura de la voz: autocorrelación normalizada a media frecuencia de muestreo */
const PN = 1024;
const px = new Float32Array(PN), pc = new Float32Array(400);
export function detectPitch(time, sr) {
  for (let i = 0; i < PN; i++) px[i] = (time[2 * i] + time[2 * i + 1]) * 0.5;
  const r = sr / 2, lo = Math.floor(r / 1000), hi = Math.min(398, Math.floor(r / 75)), n = PN - hi;
  let e0 = 0; for (let i = 0; i < n; i++) e0 += px[i] * px[i];
  if (e0 / n < 1e-6) return [0, 0];
  let e = 0; for (let i = lo; i < lo + n; i++) e += px[i] * px[i];
  let best = 0;
  for (let L = lo; L <= hi; L++) {
    let s = 0; for (let i = 0; i < n; i++) s += px[i] * px[i + L];
    pc[L] = s / Math.sqrt(e0 * e + 1e-12);
    if (pc[L] > best) best = pc[L];
    e += px[L + n] * px[L + n] - px[L] * px[L];
  }
  if (best < 0.6) return [0, best];
  for (let L = lo + 1; L < hi; L++) if (pc[L] > 0.9 * best && pc[L] >= pc[L - 1] && pc[L] >= pc[L + 1]) {
    const a = pc[L - 1], b = pc[L], c = pc[L + 1];
    return [r / (L + 0.5 * (a - c) / (a - 2 * b + c || 1)), b];
  }
  return [0, best];
}

export class Analyzer {
  constructor(sampleRate, fftSize) {
    this.sr = sampleRate; this.bins = fftSize / 2;
    const hz = sampleRate / fftSize;
    this.edges = Array.from({ length: BANDS + 1 }, (_, i) => 40 * Math.pow(11000 / 40, i / BANDS) / hz);
    this.freq = this.edges.slice(0, BANDS).map((e, i) => Math.sqrt(e * this.edges[i + 1]) * hz);
    this.db = new Float32Array(BANDS).fill(-100); this.pdb = new Float32Array(BANDS).fill(-100);
    this.peak = new Float32Array(BANDS).fill(-60);
    this.bands = new Float32Array(BANDS);
    this.kickOn = new Onset(0.2, 1.1); this.snapOn = new Onset(0.12, 1.1); this.tempo = new Tempo();
    this.noise = -70; this.frame = 0; this.phraseTick = 0;
    this.out = {
      bands: this.bands, bass: 0, mid: 0, high: 0, level: 0, gate: 0, rms: 0,
      kick: 0, snap: 0, kickHit: false, tick: false, ticks: 0,
      bpm: 0, conf: 0, phase: 0, pulse: 0, period: 0.5,
      voice: 0, pitch: 0.4, note: -1, hz: 0,
    };
  }
  /** spec: dB por bin · time: muestras · now y dt en segundos */
  update(spec, time, now, dt, sens = 1) {
    const o = this.out, B = BANDS;
    dt = clamp(dt, 0.001, 0.1);
    let sum = 0; for (let i = 0; i < time.length; i++) sum += time[i] * time[i];
    o.rms = Math.sqrt(sum / time.length);
    // compuerta: el piso de ruido baja rápido y sube muy lento, así el silencio queda en silencio
    const loud = 20 * Math.log10(o.rms + 1e-7);
    this.noise = loud < this.noise ? follow(this.noise, loud, dt, 0.3, 0.3) : Math.min(-48, this.noise + 0.6 * dt);
    this.noise = Math.max(this.noise, -90);
    o.gate = follow(o.gate, smooth(5, 14, loud - this.noise) * smooth(-72 - 8 * (sens - 1), -58 - 8 * (sens - 1), loud), dt, 0.03, 0.25);

    // bandas logarítmicas en dB, con ganancia propia por banda (el pico de cada una es su techo)
    let top = -100;
    for (let b = 0; b < B; b++) {
      const lo = this.edges[b], hi = this.edges[b + 1];
      let v;
      if (hi - lo < 1.5) { const c = (lo + hi) / 2, i = c | 0, f = c - i; v = spec[i] * (1 - f) + spec[i + 1] * f; }
      else { let s = 0, n = 0; for (let i = Math.round(lo); i < Math.min(this.bins, Math.round(hi)); i++) { s += Math.pow(10, spec[i] / 10); n++; } v = 10 * Math.log10(s / Math.max(1, n) + 1e-12); }
      this.pdb[b] = this.db[b]; this.db[b] = Math.max(-100, isFinite(v) ? v : -100);
      this.peak[b] = Math.max(this.peak[b] - 1.6 * dt, this.db[b], -78);
      if (this.peak[b] > top) top = this.peak[b];
    }
    let lowF = 0, highF = 0, nl = 0, nh = 0, bs = 0, ms = 0, hs = 0, nb = 0, nm = 0, nhh = 0;
    for (let b = 0; b < B; b++) {
      const ref = Math.max(this.peak[b], top - 26);
      const v = Math.pow(clamp((this.db[b] - ref + 30) / 30), 1.7 / sens) * o.gate;
      this.bands[b] = follow(this.bands[b], v, dt, 0.012, 0.16);
      const d = Math.max(0, Math.max(this.db[b], ref - 34) - Math.max(this.pdb[b], ref - 34)), f = this.freq[b];
      if (f < 160) { lowF += d; nl++; } else if (f > 900) { highF += d; nh++; }
      if (f < 180) { bs += v; nb++; } else if (f < 2200) { ms += v; nm++; } else { hs += v; nhh++; }
    }
    lowF = lowF / nl * o.gate; highF = highF / nh * o.gate;
    o.bass = follow(o.bass, bs / nb, dt, 0.015, 0.2);
    o.mid = follow(o.mid, ms / nm, dt, 0.03, 0.25);
    o.high = follow(o.high, hs / nhh, dt, 0.012, 0.14);
    o.level = follow(o.level, clamp(0.4 * o.bass + 0.45 * o.mid + 0.25 * o.high), dt, 0.03, 0.3);

    const k = this.kickOn.push(lowF, now, dt, sens), s = this.snapOn.push(highF, now, dt, sens);
    o.kickHit = k > 0;
    o.kick = Math.max(o.kick * Math.exp(-dt / 0.13), k > 0 ? 0.55 + 0.45 * k : 0);
    o.snap = Math.max(o.snap * Math.exp(-dt / 0.09), s > 0 ? 0.4 + 0.6 * s : 0);

    o.tick = this.tempo.push(lowF + 0.5 * highF, now, dt);
    if (o.tick) o.ticks++;
    o.conf = this.tempo.conf * o.gate; o.bpm = 60 / this.tempo.period; o.phase = this.tempo.phase; o.period = this.tempo.period;
    // pulso con anticipación: crece antes del golpe y cae después, no salta
    const ph = o.phase; o.pulse = (Math.exp(-ph * 4.5) + Math.exp(-(1 - ph) * 14)) * o.conf;

    if (this.frame++ % 2 === 0) {
      const [f, c] = o.gate > 0.2 ? detectPitch(time, this.sr) : [0, 0];
      const ok = f > 75 && f < 1000 && c > 0.72;
      o.voice = follow(o.voice, ok ? smooth(0.7, 0.92, c) * o.gate : 0, dt * 2, 0.06, 0.25);
      if (ok) {
        o.hz = f; o.pitch = follow(o.pitch, clamp(Math.log2(f / 80) / 3.6), dt * 2, 0.07, 0.07);
        o.note = ((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12; this.noteAt = now;
      } else if (now - (this.noteAt || 0) > 0.6) o.note = -1;
    }
    return o;
  }
}

/* Señal de reposo: una respiración lenta para la portada y los silencios */
export function idle(t, out) {
  const b = (t * 0.55) % 1, breathe = 0.5 + 0.5 * Math.sin(t * 0.8);
  for (let i = 0; i < BANDS; i++) out.bands[i] = 0.22 + 0.3 * breathe * (0.5 + 0.5 * Math.sin(i * 0.55 + t * 1.1) * Math.sin(i * 0.21 - t * 0.7));
  out.bass = 0.3 * Math.exp(-b * 4); out.mid = 0.18 + 0.12 * breathe; out.high = 0.1; out.level = 0.2 + 0.15 * breathe;
  out.kick = 0.7 * Math.exp(-b * 6); out.pulse = 0.5 * Math.exp(-b * 4); out.gate = 1; out.voice = 0; out.pitch = 0.4 + 0.2 * Math.sin(t * 0.13);
  out.kickHit = out.tick = false; out.snap = 0; out.note = -1; out.conf = 0;
  return out;
}

/* Historia circular: columna = instante, fila = banda. RGBA = banda, nivel, bombo, oleaje (banda suavizada para deformar) */
export class History {
  constructor() { this.data = new Uint8Array(HIST_LEN * BANDS * 4); this.head = 0; this.col = 0; this.clock = 0; this.dirty = true; this.last = new Float32Array(BANDS + 2); this.s1 = new Float32Array(BANDS); this.s2 = new Float32Array(BANDS); }
  push(o, dt) {
    this.clock += Math.min(dt, 0.25) * HIST_RATE;
    const to = Math.floor(this.clock), n = to - this.col, L = this.last;
    // si pasaron varias columnas (pocos fps) se interpola: la onda sale continua, sin escalones
    for (let c = 1; c <= n; c++) {
      this.col++; const x = this.col % HIST_LEN, k = 1 / (n - c + 1);
      for (let b = 0; b < BANDS; b++) L[b] += (o.bands[b] - L[b]) * k;
      L[BANDS] += (o.level - L[BANDS]) * k; L[BANDS + 1] += (o.kick - L[BANDS + 1]) * k;
      const lv = clamp(L[BANDS]) * 255, kk = clamp(L[BANDS + 1]) * 255;
      for (let b = 0; b < BANDS; b++) {
        // promedio gaussiano entre bandas y dos polos en el tiempo: sin ataques bruscos que plieguen las líneas
        let sum = 0, w = 0; for (let j = -4; j <= 4; j++) if (b + j >= 0 && b + j < BANDS) { const g = Math.exp(-j * j / 6); sum += L[b + j] * g; w += g; }
        this.s1[b] += (sum / w - this.s1[b]) * .17; this.s2[b] += (this.s1[b] - this.s2[b]) * .17;
        const i = (b * HIST_LEN + x) * 4; this.data[i] = clamp(L[b]) * 255; this.data[i + 1] = lv; this.data[i + 2] = kk; this.data[i + 3] = clamp(this.s2[b] * 1.3) * 255;
      }
      this.dirty = true;
    }
    this.head = this.clock % HIST_LEN;
  }
}

/* Conexión con Web Audio */
export class Ear {
  constructor() {
    const C = window.AudioContext || window.webkitAudioContext;
    this.ctx = new C({ latencyHint: 'interactive' });
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0;
    this.spec = new Float32Array(this.an.frequencyBinCount); this.time = new Float32Array(this.an.fftSize);
    this.core = new Analyzer(this.ctx.sampleRate, this.an.fftSize);
    // salida muda: Android suspende el análisis si el grafo no llega al destino
    const mute = this.ctx.createGain(); mute.gain.value = 0; this.an.connect(mute); mute.connect(this.ctx.destination);
    this.mic = null; this.stream = null; this.media = null; this.rmsMax = 0; this.micAt = 0; this.tries = 0;
  }
  get running() { return this.ctx.state === 'running'; }
  get micSilent() { return !!this.mic && performance.now() - this.micAt > 3000 && this.rmsMax < 2e-4; }
  resume() { if (!this.running) this.ctx.resume().catch(() => {}); }
  read(now, dt, sens) {
    this.an.getFloatFrequencyData(this.spec); this.an.getFloatTimeDomainData(this.time);
    const o = this.core.update(this.spec, this.time, now, dt, sens);
    if (o.rms > this.rmsMax) this.rmsMax = o.rms;
    return o;
  }
  async openMic(plain = false) {
    this.closeMic();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: plain ? true : { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.mic = this.ctx.createMediaStreamSource(this.stream); this.mic.connect(this.an);
    this.rmsMax = 0; this.micAt = performance.now();
  }
  closeMic() { this.stream?.getTracks().forEach(t => t.stop()); this.mic?.disconnect(); this.stream = this.mic = null; }
  openMedia(el) {
    this.closeMic();
    if (!this.media) { this.media = this.ctx.createMediaElementSource(el); this.media.connect(this.an); this.media.connect(this.ctx.destination); }
  }
  // si el micrófono entrega silencio absoluto, se reabre con el procesamiento normal del teléfono
  async watch() {
    if (!this.running) return this.resume();
    if (this.micSilent && this.tries < 2) { this.tries++; await this.openMic(this.tries === 1); }
  }
}
