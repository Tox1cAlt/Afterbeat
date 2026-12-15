// Shared renderer state: settings, now-playing, palette, audio features, playback clock.
export const DEFAULT_PALETTE = {
  primary: [255, 86, 160], secondary: [255, 150, 64], tertiary: [140, 90, 255],
  dark: [24, 10, 22], light: [255, 220, 236], text: [255, 255, 255], isDark: true
};

export const S = {
  settings: null, media: { status: 'Stopped', title: '', artist: '' }, mediaAt: performance.now(),
  art: null, palette: DEFAULT_PALETTE, audio: { level: 0, bass: 0, mid: 0, high: 0, beat: 0, flux: 0, live: false },
  lyrics: null, albums: [], video: null, queue: [], recent: [], liked: false, spotify: { connected: false }, env: { optimized: false, battery: false, fullscreen: false }, displays: [], local: null
};
const subs = new Set();
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
function emit(what) { for (const f of subs) { try { f(what, S); } catch (e) { console.error(e); } } }

export async function boot() {
  const ab = window.ab;
  const init = await ab.init();
  Object.assign(S, {
    settings: init.settings, art: init.art, lyrics: init.lyrics, albums: init.albums || [], video: init.video,
    palette: init.palette || DEFAULT_PALETTE, env: init.env, displays: init.displays,
    queue: init.queue || [], recent: init.recent || [], liked: !!init.liked, spotify: init.spotify || { connected: false }
  });
  setMedia(init.media);
  ab.onMedia(m => { setMedia(m); emit('media'); });
  ab.onArt(a => { S.art = a || null; emit('art'); });
  ab.onPalette(p => { S.palette = p || DEFAULT_PALETTE; emit('palette'); });
  ab.onAudio(a => { S.audio = a; emit('audio'); });
  ab.onLyrics(l => { S.lyrics = l; emit('lyrics'); });
  ab.onAlbums(a => { S.albums = a || []; emit('albums'); });
  ab.onVideo(v => { S.video = v; emit('video'); });
  ab.onSettings(s => { S.settings = s; emit('settings'); });
  ab.onEnv(e => { S.env = e; emit('env'); });
  ab.onLocal(l => { S.local = l; emit('local'); });
  ab.onQueue(q => { S.queue = q || []; emit('queue'); });
  ab.onRecent(r => { S.recent = r || []; emit('recent'); });
  ab.onLiked(l => { S.liked = !!l?.liked; emit('liked'); });
  ab.onSpotify(st => { S.spotify = st; emit('spotify'); });
  ab.onCap?.(c => { S.cap = c || 0; emit('cap'); });
  emit('init');
  return S;
}

function setMedia(m) {
  if (!m) return;
  S.media = m;
  S.mediaAt = performance.now();
  // Seconds elapsed between the app's timeline update and the helper sampling it.
  let lag = 0;
  if (m.updated > 1e12 && m.now > 1e12) lag = Math.max(0, Math.min(m.duration > 0 ? m.duration : 3600, (m.now - m.updated) / 1000));
  S.mediaBase = (m.position || 0) + (m.status === 'Playing' ? lag : 0);
}

export const isPlaying = () => S.media.status === 'Playing';

let lastPos = 0, lastKey = '';
/** Current playback position in seconds, extrapolated and kept monotonic while playing. */
export function positionNow() {
  const m = S.media;
  let p = S.mediaBase || 0;
  if (m.status === 'Playing') p += (performance.now() - S.mediaAt) / 1000;
  if (m.duration > 0) p = Math.min(p, m.duration);
  if (m.key === lastKey && m.status === 'Playing' && p < lastPos && lastPos - p < 0.6) p = lastPos; // jitter guard
  lastPos = p; lastKey = m.key;
  return p;
}

export const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const fmt = (s) => { s = Math.max(0, s | 0); return `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`; };

/** Applies palette as CSS custom properties so every surface tints with the album. */
export function applyPaletteVars(el = document.documentElement) {
  const p = S.palette;
  const accent = S.settings && S.settings.accent !== 'album' ? hexToRgb(S.settings.accent) : p.primary;
  el.style.setProperty('--accent', rgb(accent));
  el.style.setProperty('--accent-rgb', `${accent[0] | 0},${accent[1] | 0},${accent[2] | 0}`);
  el.style.setProperty('--accent2', rgb(p.secondary));
  el.style.setProperty('--accent3', rgb(p.tertiary));
  el.style.setProperty('--tint-dark', rgb(p.dark));
  el.style.setProperty('--tint-dark-rgb', `${p.dark[0] | 0},${p.dark[1] | 0},${p.dark[2] | 0}`);
  el.style.setProperty('--tint-light', rgb(p.light));
}
export function hexToRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  if (!m) return DEFAULT_PALETTE.primary;
  const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
