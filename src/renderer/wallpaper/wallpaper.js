// Live wallpaper (sits behind the desktop icons). While a song plays it shows its music video (a matching local
// file, or an official YouTube embed when you add your own API key) or animated album art; when the music
// stops it melts back into your own wallpaper.
import { boot, S, subscribe, positionNow, isPlaying, rgb } from '../shared/core.js';

await boot();
const ab = window.ab;
const $ = (s) => document.querySelector(s);
const base = $('#base'), amb = $('#ambient'), a1 = $('#art1'), a2 = $('#art2'), vid = $('#vid'), yt = $('#yt'), shade = $('#shade');

ab.wallpaperBase?.().then(src => { if (src) base.style.backgroundImage = `url("${src}")`; });

let front = a1, back = a2, curArt = null;
async function blurredArt(src) {
  const img = new Image(); img.src = src; await img.decode();
  const w = 640, h = 360, c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.filter = `blur(${22 + (S.settings.wallpaper.blur || 0)}px) saturate(1.4) brightness(.82)`;
  const k = Math.max(w / img.width, h / img.height) * 1.3;
  g.drawImage(img, (w - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k);
  return c.toDataURL('image/jpeg', 0.85);
}
async function setArt() {
  const src = S.art?.data;
  if (!src || src === curArt) return;
  curArt = src;
  let url = src; try { url = await blurredArt(src); } catch {}
  if (curArt !== src) return;
  back.style.backgroundImage = `url("${url}")`;
  back.classList.add('on'); front.classList.remove('on');
  [front, back] = [back, front];
}

let videoKey = null;
function setVideo() {
  const v = S.video, k = v ? (v.kind + (v.url || v.id)) : null;
  if (k === videoKey) return;
  videoKey = k;
  vid.classList.remove('on'); yt.classList.remove('on');
  vid.removeAttribute('src'); vid.load(); yt.src = 'about:blank';
  if (!v) return;
  if (v.kind === 'file') {
    vid.src = v.url; vid.currentTime = positionNow();
    vid.oncanplay = () => { vid.classList.add('on'); if (isPlaying()) vid.play().catch(() => {}); };
  } else if (v.kind === 'youtube') {
    const start = Math.floor(positionNow());
    yt.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&modestbranding=1&playsinline=1&rel=0&enablejsapi=1&start=${start}`;
    yt.onload = () => setTimeout(() => yt.classList.add('on'), 1200);
  }
}
const ytCmd = (func, args = []) => yt.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');

function update() {
  const w = S.settings.wallpaper;
  const playing = isPlaying() || (S.local && S.local.playing);
  const hasVideo = !!S.video;
  const showAmbient = playing && (hasVideo || w.mode !== 'video-only');
  document.body.classList.toggle('active', showAmbient);
  document.body.classList.toggle('video', hasVideo);
  shade.style.opacity = w.dim;
  const p = S.palette;
  document.documentElement.style.setProperty('--acc', p.primary.map(v => v | 0).join(','));
  amb.style.background = `radial-gradient(120% 90% at 20% 15%, ${rgb(p.primary, .55)}, transparent 60%),
    radial-gradient(100% 80% at 85% 85%, ${rgb(p.secondary, .45)}, transparent 60%),
    radial-gradient(80% 70% at 70% 20%, ${rgb(p.tertiary, .35)}, transparent 60%), ${rgb(p.dark)}`;
}

// keep the video in time with the song
setInterval(() => {
  if (!S.video) return;
  const pos = positionNow(), playing = isPlaying();
  if (S.video.kind === 'file' && vid.readyState >= 2) {
    if (playing && vid.paused) vid.play().catch(() => {});
    if (!playing && !vid.paused) vid.pause();
    if (Math.abs(vid.currentTime - pos) > 1.2 && pos < (vid.duration || 1e9)) vid.currentTime = pos;
  } else if (S.video.kind === 'youtube') {
    ytCmd(playing ? 'playVideo' : 'pauseVideo');
  }
}, 1000);
let lastSeekKey = '';
subscribe((what) => {
  if (what === 'media' && S.video?.kind === 'youtube') {
    // resync on explicit seeks (big jumps)
    const k = `${S.media.key}|${Math.round((S.media.position || 0) / 5)}`;
    if (k !== lastSeekKey) { lastSeekKey = k; ytCmd('seekTo', [positionNow(), true]); }
  }
});

// gentle breathing with the bass — opacity only (compositor), ~30 fps
const pulse = $('#pulse');
let bv = 0, lastF = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (now - lastF < 1000 / (S.cap ? Math.min(30, S.cap) : 30)) return; lastF = now;
  const playing = isPlaying();
  bv += ((playing ? (S.audio.bass || 0) * 0.5 + (S.audio.beat || 0) * 0.5 : 0) - bv) * 0.3;
  pulse.style.opacity = bv.toFixed(3);
}
requestAnimationFrame(frame);

subscribe((what) => {
  if (what === 'art' || what === 'init') setArt();
  if (what === 'video') setVideo();
  update();
});
setArt(); setVideo(); update();
