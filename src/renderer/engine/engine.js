// Engine (hidden window): system-audio loopback analysis, beat detection, album palette,
// tray "afterglow" icon and the local-file player.
import { boot, S, subscribe, DEFAULT_PALETTE } from '../shared/core.js';

const ab = window.ab;
await boot();

// ------------------------------------------------------------------ audio loopback
let ctx = null, analyser = null, freq = null, wave = null, binHz = 0;
let live = false;
async function startCapture() {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { width: 1, height: 1, frameRate: 1 } });
    stream.getVideoTracks().forEach(t => t.stop()); // audio only — no screen is kept
    if (!stream.getAudioTracks().length) throw new Error('no loopback audio track');
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const src = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.55;
    src.connect(analyser); // not connected to destination: we only listen
    freq = new Uint8Array(analyser.frequencyBinCount);
    wave = new Float32Array(analyser.fftSize);
    binHz = ctx.sampleRate / analyser.fftSize;
    live = true;
    stream.getAudioTracks()[0].addEventListener('ended', () => { live = false; setTimeout(startCapture, 2000); });
    console.log('[engine] loopback capture running', ctx.sampleRate);
  } catch (e) {
    live = false;
    console.warn('[engine] loopback unavailable, using simulated motion:', e.message);
    setTimeout(startCapture, 10000);
  }
}
startCapture();

function band(lo, hi) {
  const a = Math.max(1, Math.floor(lo / binHz)), b = Math.min(freq.length - 1, Math.ceil(hi / binHz));
  let s = 0; for (let i = a; i <= b; i++) s += freq[i];
  return s / ((b - a + 1) * 255);
}

// Adaptive normalisation: loud masters and quiet verses both use the full range.
const peaks = { level: 0.2, bass: 0.3, mid: 0.2, high: 0.15 };
function norm(key, v) {
  peaks[key] = Math.max(v, peaks[key] * 0.9985, 0.02);
  return Math.min(1, v / peaks[key]);
}

const fluxHist = [];
let prevLow = null, lastBeat = 0, beat = 0;
const out = { level: 0, bass: 0, mid: 0, high: 0, beat: 0, flux: 0, live: false, bpm: 0, bands: [] };
const NB = 32, bandPeak = new Float32Array(NB).fill(0.2), bandVal = new Float32Array(NB);
const beatTimes = [];
let silentFor = 0;

function analyse(dt) {
  const sens = S.settings?.edge?.sensitivity ?? 1;
  const playing = S.media.status === 'Playing' || (S.local && S.local.playing);
  if (live && analyser) {
    analyser.getByteFrequencyData(freq);
    analyser.getFloatTimeDomainData(wave);
    let rms = 0; for (let i = 0; i < wave.length; i += 2) rms += wave[i] * wave[i];
    rms = Math.sqrt(rms / (wave.length / 2));
    const bass = band(30, 150), mid = band(150, 2000), high = band(2000, 10000);

    // Spectral flux over the low end → kicks.
    const lo = Math.ceil(180 / binHz);
    let flux = 0;
    if (prevLow) for (let i = 1; i < lo; i++) { const d = freq[i] - prevLow[i]; if (d > 0) flux += d; }
    prevLow = freq.slice(0, lo);
    flux /= lo * 255;
    fluxHist.push(flux); if (fluxHist.length > 60) fluxHist.shift();
    const mean = fluxHist.reduce((a, b) => a + b, 0) / fluxHist.length;
    const sd = Math.sqrt(fluxHist.reduce((a, b) => a + (b - mean) ** 2, 0) / fluxHist.length);
    const now = performance.now();
    if (flux > mean + 1.4 * sd && flux > 0.012 && now - lastBeat > 260 && rms > 0.01) {
      beatTimes.push(now); if (beatTimes.length > 16) beatTimes.shift();
      lastBeat = now; beat = 1;
    }
    if (beatTimes.length > 4) {
      const iv = []; for (let i = 1; i < beatTimes.length; i++) iv.push(beatTimes[i] - beatTimes[i - 1]);
      iv.sort((a, b) => a - b); const med = iv[iv.length >> 1];
      out.bpm = med > 0 ? Math.round(60000 / med) : 0;
    }
    beat = Math.max(0, beat - dt * 3.2);

    silentFor = rms < 0.003 ? silentFor + dt : 0;
    const k = (key, v, att = 0.6, rel = 0.12) => { const n = Math.min(1, norm(key, v) * sens); out[key] += (n - out[key]) * (n > out[key] ? att : rel); };
    k('level', rms); k('bass', bass, 0.7, 0.15); k('mid', mid); k('high', high, 0.7, 0.2);
    out.beat = beat; out.flux = flux; out.live = silentFor < 1.5;
    // 32 log-spaced bands, 40 Hz – 14 kHz, each auto-levelled, for the equalizer
    for (let b = 0; b < NB; b++) {
      const lo = 40 * Math.pow(14000 / 40, b / NB), hi = 40 * Math.pow(14000 / 40, (b + 1) / NB);
      const v = band(lo, hi);
      bandPeak[b] = Math.max(v, bandPeak[b] * 0.997, 0.04);
      bandVal[b] = Math.min(1, (v / bandPeak[b]) * sens);
    }
    out.bands = Array.from(bandVal, x => Math.round(x * 100) / 100);
  } else {
    // Simulated: gentle breathing while something plays, so the light still lives.
    const t = performance.now() / 1000;
    const target = playing ? 0.45 + 0.2 * Math.sin(t * 2.1) + 0.1 * Math.sin(t * 5.3) : 0;
    out.level += (target - out.level) * 0.05; out.bass = out.level; out.mid = out.level * 0.8; out.high = out.level * 0.5;
    out.beat = 0; out.live = false;
  }
  if (!playing) { for (const key of ['level', 'bass', 'mid', 'high']) out[key] *= 0.9; out.bands = out.bands.map(x => x * 0.9); }
}

let lastT = performance.now(), sendAcc = 0;
setInterval(() => {
  const now = performance.now(); const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
  analyse(dt);
  sendAcc += dt;
  const interval = S.env?.optimized ? 1 / 30 : 1 / 60;
  if (sendAcc >= interval) { sendAcc = 0; ab.sendAudio({ ...out, t: now }); }
}, 1000 / 60);

// ------------------------------------------------------------------ palette from album art
function rgb2hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
  }
  return [h, s, l];
}
function hsl2rgb([h, s, l]) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = t => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
const glowify = (c, minS = 0.55, lo = 0.52, hi = 0.66) => { const [h, s, l] = rgb2hsl(c); return hsl2rgb([h, Math.max(s, minS), Math.min(hi, Math.max(lo, l))]); };
const hueDist = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 1 - d); };

export async function extractPalette(src) {
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = src;
  await img.decode();
  const c = document.createElement('canvas'); c.width = c.height = 48;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 48, 48);
  const px = g.getImageData(0, 0, 48, 48).data;
  const pts = []; for (let i = 0; i < px.length; i += 4) pts.push([px[i], px[i + 1], px[i + 2]]);
  // k-means, k = 7
  const K = 7; let cent = Array.from({ length: K }, (_, i) => pts[Math.floor((i + 0.5) * pts.length / K)].slice());
  let assign = new Array(pts.length).fill(0);
  for (let it = 0; it < 10; it++) {
    const sum = cent.map(() => [0, 0, 0, 0]);
    pts.forEach((p, i) => {
      let best = 0, bd = 1e9;
      cent.forEach((c, j) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; best = j; } });
      assign[i] = best; const s = sum[best]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    });
    cent = sum.map((s, j) => s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : cent[j]);
  }
  const counts = cent.map((_, j) => assign.filter(a => a === j).length);
  const clusters = cent.map((c, j) => { const [h, s, l] = rgb2hsl(c); return { c, h, s, l, n: counts[j] / pts.length }; }).filter(x => x.n > 0);
  const dominant = clusters.slice().sort((a, b) => b.n - a.n)[0];
  // Theme colour = what the cover *looks like* overall: area matters most, then colourfulness.
  // (Small bright details like text no longer win over the cover's main colour.)
  const score = (x) => (x.l < 0.08 || x.l > 0.95 ? 0.15 : 1) * Math.pow(x.n, 0.9) * (0.25 + x.s) * (1 - Math.abs(x.l - 0.5) * 0.8);
  const vivid = clusters.slice().sort((a, b) => score(b) - score(a));
  const primary = vivid[0];
  const secondary = vivid.find(x => hueDist(x.h, primary.h) > 0.08 && x.s > 0.2) || vivid[1] || primary;
  const tertiary = vivid.find(x => x !== secondary && hueDist(x.h, primary.h) > 0.05 && hueDist(x.h, secondary.h) > 0.05) || secondary;
  const grey = primary.s < 0.15; // monochrome cover → warm white light
  const P = grey ? [255, 214, 170] : glowify(primary.c);
  const S2 = grey ? [255, 170, 110] : glowify(secondary.c, 0.45, 0.5, 0.68);
  const T = grey ? [255, 240, 220] : glowify(tertiary.c, 0.4, 0.5, 0.7);
  const [dh, ds] = rgb2hsl(dominant.c);
  const dark = hsl2rgb([dh, Math.min(0.5, ds), 0.09]);
  const light = hsl2rgb([primary.h, Math.min(0.6, primary.s), 0.88]);
  return { primary: P, secondary: S2, tertiary: T, dark, light, text: [255, 255, 255], isDark: dominant.l < 0.55 };
}

let artImage = null;
async function onArt() {
  const src = S.art?.data;
  console.log('[engine] art', src ? src.slice(0, 40) : 'none');
  if (!src) { ab.sendPalette(DEFAULT_PALETTE); artImage = null; drawTray(true); return; }
  try {
    const p = await extractPalette(src); ab.sendPalette(p);
    console.log('[engine] palette', JSON.stringify(p.primary), JSON.stringify(p.secondary));
    artImage = new Image(); artImage.crossOrigin = 'anonymous'; artImage.src = src; await artImage.decode().catch(() => {});
    drawTray(true);
  } catch (e) { console.warn('[engine] palette failed', e && (e.message || e)); ab.sendPalette(DEFAULT_PALETTE); }
}
subscribe((what) => { if (what === 'art' || what === 'init') onArt(); });

// ------------------------------------------------------------------ tray afterglow: cover + beating ring
const tc = document.createElement('canvas'); tc.width = tc.height = 64;
const tg = tc.getContext('2d');
let trayIdle = false;
function drawTray(force) {
  const playing = S.media.status === 'Playing' || (S.local && S.local.playing);
  if (!playing && trayIdle && !force) return;
  trayIdle = !playing;
  const p = S.palette || DEFAULT_PALETTE;
  tg.clearRect(0, 0, 64, 64);
  const ring = playing ? 3 + out.beat * 4 + out.bass * 2 : 3;
  tg.save(); tg.beginPath(); tg.arc(32, 32, 32 - ring - 2, 0, Math.PI * 2); tg.clip();
  if (artImage && artImage.complete) tg.drawImage(artImage, 0, 0, 64, 64);
  else { const gr = tg.createLinearGradient(0, 0, 64, 64); gr.addColorStop(0, '#ff4f9d'); gr.addColorStop(1, '#ff9a3d'); tg.fillStyle = gr; tg.fillRect(0, 0, 64, 64); }
  tg.restore();
  tg.beginPath(); tg.arc(32, 32, 32 - ring / 2 - 1, 0, Math.PI * 2);
  tg.lineWidth = ring; tg.strokeStyle = `rgba(${p.primary.map(v => v | 0).join(',')},${playing ? 0.75 + out.beat * 0.25 : 0.6})`;
  tg.shadowColor = tg.strokeStyle; tg.shadowBlur = playing ? 6 + out.beat * 8 : 0; tg.stroke();
  try { ab.sendTrayImage(tc.toDataURL('image/png')); } catch { artImage = null; }
}
setInterval(() => drawTray(false), 280);

// ------------------------------------------------------------------ local files player
const audio = new Audio(); audio.preload = 'auto';
let queue = [], qi = -1;
const send = () => ab.sendLocalState({ active: qi >= 0, playing: !audio.paused, track: queue[qi] || null, position: audio.currentTime, duration: audio.duration || 0, queue: queue.length });
async function playIndex(i) {
  if (i < 0 || i >= queue.length) return;
  qi = i; const t = queue[i];
  audio.src = t.url; await audio.play().catch(e => console.warn(e));
  const cover = await ab.libraryCover(t.file);
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || 'Unknown artist', album: t.album || '', artwork: cover ? [{ src: cover, sizes: '512x512' }] : [] });
  send();
}
navigator.mediaSession.setActionHandler('play', () => audio.play());
navigator.mediaSession.setActionHandler('pause', () => audio.pause());
navigator.mediaSession.setActionHandler('nexttrack', () => playIndex((qi + 1) % queue.length));
navigator.mediaSession.setActionHandler('previoustrack', () => audio.currentTime > 3 ? (audio.currentTime = 0) : playIndex(Math.max(0, qi - 1)));
navigator.mediaSession.setActionHandler('seekto', (d) => { audio.currentTime = d.seekTime; });
const pos = () => { if (audio.duration) navigator.mediaSession.setPositionState({ duration: audio.duration, position: audio.currentTime, playbackRate: 1 }); };
audio.addEventListener('ended', () => playIndex(qi + 1 < queue.length ? qi + 1 : 0));
['play', 'pause', 'seeked', 'loadedmetadata'].forEach(ev => audio.addEventListener(ev, () => { pos(); send(); }));
ab.onLocalPlay(({ tracks, index }) => { queue = tracks; playIndex(index || 0); });
ab.onLocalControl((c) => {
  if (c.cmd === 'playpause') audio.paused ? audio.play() : audio.pause();
  else if (c.cmd === 'play') audio.play();
  else if (c.cmd === 'pause') audio.pause();
  else if (c.cmd === 'next') playIndex((qi + 1) % queue.length);
  else if (c.cmd === 'prev') audio.currentTime > 3 ? (audio.currentTime = 0) : playIndex(Math.max(0, qi - 1));
  else if (c.cmd === 'seek') audio.currentTime = c.pos;
});
