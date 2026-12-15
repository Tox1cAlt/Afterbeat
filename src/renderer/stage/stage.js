// Desktop player ("stage"): clock, Up Next (Spotify queue) / Recently played / Playlists, album cover flow,
// glass player bar with real Spotify controls, Spotify search, lyrics.
import { boot, S, subscribe, positionNow, fmt, applyPaletteVars, isPlaying } from '../shared/core.js';
import { tick as lyricsTick } from './lyrics.js';

const ab = window.ab;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
  queue: '<svg class="i" viewBox="0 0 24 24"><path d="M4 6h12M4 12h12M4 18h7M18 15v6M15 18h6"/></svg>',
  open: '<svg class="i" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>'
};
await boot();

// ------------------------------------------------------------------ click-through: only real UI catches the mouse
let ignoring = true, dragging = null;
function setIgnore(v) { if (v !== ignoring) { ignoring = v; ab.stageIgnore(v); } }
addEventListener('mousemove', (e) => {
  if (dragging) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const hit = el && (el.closest('.hit, .menu, #search, .card, .glass') || (document.body.classList.contains('edit') && el.closest('.movable')));
  setIgnore(!hit);
}, { passive: true });
addEventListener('mouseleave', () => !dragging && setIgnore(true));

// Cursor parallax: everything floats slightly with the mouse, deeper layers move more.
const par = { tx: 0, ty: 0, x: 0, y: 0 };
addEventListener('mousemove', (e) => { par.tx = (e.clientX / innerWidth) * 2 - 1; par.ty = (e.clientY / innerHeight) * 2 - 1; }, { passive: true });

let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2600); }
async function act(p, okMsg) {
  try { const r = await p; if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(/premium/i.test(e.message) ? 'Spotify Premium is needed for playback control' : /device/i.test(e.message) ? 'Open Spotify on a device first' : 'Spotify: ' + e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
}

// ------------------------------------------------------------------ frosted glass: a pre-blurred copy of what's behind
let frostSrc = null, baseWall = null;
ab.wallpaperBase?.().then(b => { baseWall = b; makeFrost(); });
async function blurred(src, w = 384, h = 216) {
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.filter = 'blur(26px) saturate(1.5) brightness(.8)';
  const s = Math.max(w / img.width, h / img.height) * 1.35;
  g.drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
  return c.toDataURL('image/jpeg', 0.8);
}
async function makeFrost() {
  const src = (isPlaying() && S.art?.data && S.settings.wallpaper.enabled) ? S.art.data : baseWall;
  if (!src || src === frostSrc) return;
  frostSrc = src;
  try { document.documentElement.style.setProperty('--frost', `url("${await blurred(src)}")`); placeFrost(); } catch {}
}
function placeFrost() {
  for (const el of document.querySelectorAll('.glass')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    el.style.setProperty('--fx', `${-r.left}px`); el.style.setProperty('--fy', `${-r.top}px`);
    el.style.setProperty('--fw', `${innerWidth}px`); el.style.setProperty('--fh', `${innerHeight}px`);
  }
}
addEventListener('resize', placeFrost);

// ------------------------------------------------------------------ settings → layout
function applySettings() {
  const p = S.settings.player;
  document.body.classList.remove('style-albums', 'style-dial', 'style-pearl');
  document.body.classList.add('style-' + (p.style || 'albums'));
  document.body.style.setProperty('--s', p.scale || 1);
  $('#clock').classList.toggle('hidden', !p.clock);
  $('#playlist').classList.toggle('hidden', !p.showPlaylist);
  $('#center').classList.toggle('hidden', !p.showCoverflow);
  for (const el of document.querySelectorAll('.movable')) {
    const l = p.layout?.[el.dataset.id];
    el.style.setProperty('--dx', (l?.x || 0) + 'px'); el.style.setProperty('--dy', (l?.y || 0) + 'px');
  }
  $('#lyrBtn').classList.toggle('on', !!S.settings.lyrics.enabled);
  updateLyrBtn();
  applyPaletteVars();
  requestAnimationFrame(placeFrost);
}

// ------------------------------------------------------------------ clock
function clock() {
  const d = new Date();
  $('#clock .date').textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  $('#clock .h').textContent = d.getHours() % 12 || 12; $('#clock .m').textContent = String(d.getMinutes()).padStart(2, '0');
}
clock(); setInterval(clock, 5000);

// ------------------------------------------------------------------ Up Next / Recently played / Playlists / Your music
const loadLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
localStorage.removeItem('ab.history'); localStorage.removeItem('ab.favs'); // old YouTube-polluted lists
let plMode = loadLS('ab.plMode2', 'queue');
let playlists = [], library = [];
const MODES = { queue: 'Up Next', recent: 'Recently Played', playlists: 'Your Playlists', library: 'Your Music' };

function rowHTML(t, i, opts = {}) {
  return `<li class="row ${opts.cls || ''}" data-i="${i}"><img ${t.art ? `src="${esc(t.art)}"` : ''} alt=""><div><b>${esc(t.title)}</b><span>${esc(t.artist || '')}</span></div>
    ${opts.eq ? '<div class="eq"><i></i><i></i><i></i></div>' : `<div class="acts">${t.uri && t.kind === 'track' ? `<button data-a="queue" title="Add to queue">${ICON.queue}</button>` : ''}<button data-a="play" title="Play">${ICON.play}</button></div>`}</li>`;
}
function currentList() {
  if (plMode === 'queue') return S.queue;
  if (plMode === 'recent') return S.recent;
  if (plMode === 'playlists') return playlists;
  return library;
}
function renderPlaylist() {
  const m = S.media;
  $('#plName').textContent = MODES[plMode];
  $('#plSub').textContent = !S.spotify.connected && plMode !== 'library' ? 'Connect Spotify to see your queue'
    : plMode === 'queue' ? (m.device ? `Playing on ${m.device}` : 'on Spotify')
    : plMode === 'library' ? `${library.length} songs on this PC` : 'on Spotify';
  const list = currentList();
  const arts = list.filter(x => x.art).slice(0, 2);
  document.querySelectorAll('.pl-stack img').forEach((img, i) => { const a = arts[1 - i] || arts[0] || (S.art ? { art: S.art.data } : null); if (a) img.src = a.art; else img.removeAttribute('src'); });
  // now playing pinned on top of Up Next
  $('#plNow').innerHTML = (plMode === 'queue' && m.title) ? rowHTML({ title: m.title, artist: m.artist, art: S.art?.data }, -1, { cls: 'now', eq: true }) : '';
  const ol = $('#plList');
  if (!list.length) {
    ol.innerHTML = `<li class="row empty">${!S.spotify.connected && plMode !== 'library' ? 'Connect Spotify (bar → Connect) to load your queue and history.'
      : plMode === 'queue' ? 'Nothing queued. Add songs from search or Recently Played.' : plMode === 'library' ? 'Add a music folder in Settings → Desktop player.' : 'Nothing here yet.'}</li>`;
    return;
  }
  ol.innerHTML = list.slice(0, 60).map((t, i) => rowHTML(t, i)).join('');
}
$('#plList').addEventListener('click', async (e) => {
  const li = e.target.closest('.row[data-i]'); if (!li || li.classList.contains('empty')) return;
  const t = currentList()[+li.dataset.i]; if (!t) return;
  const a = e.target.closest('button')?.dataset.a;
  if (t.file) { ab.playLocal({ tracks: library, index: +li.dataset.i }); return; }
  if (a === 'queue') { await act(ab.addToQueue(t.uri), `Added “${t.title}” to the queue`); return; }
  await act(ab.playItem(t));
});
$('#plMenuBtn').onclick = (e) => {
  e.stopPropagation();
  const m = $('#plMenu'); closeMenus(m);
  m.innerHTML = Object.entries(MODES).map(([k, v]) => `<button data-m="${k}" class="${plMode === k ? 'on' : ''}">${v}</button>`).join('');
  m.classList.toggle('hidden');
  m.onclick = async (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    plMode = b.dataset.m; saveLS('ab.plMode2', plMode); m.classList.add('hidden');
    if (plMode === 'playlists' && !playlists.length) playlists = await ab.playlists();
    if (plMode === 'library') library = await ab.libraryAll().catch(() => []);
    renderPlaylist();
  };
};

// ------------------------------------------------------------------ cover flow / dial / pearl
let items = [], fi = 0, browsing = null, resetFi = true;
function nowItem() { return { kind: 'now', title: S.media.title || '', artist: S.media.artist || '', art: S.art?.data || null }; }
function buildItems() {
  if (browsing) items = browsing.albums;
  else if (!S.media.title) items = [];
  else {
    // Your real Spotify queue: what just played on the left, now playing in the middle, what's next on the right.
    const nowId = S.media.id;
    const played = (S.recent || []).filter(t => t.id !== nowId).slice(0, 3).reverse().map(t => ({ ...t, kind: 'track', role: 'played' }));
    const next = (S.queue || []).slice(0, 12).map((t, k) => ({ ...t, role: 'next', qi: k }));
    items = [...played, nowItem(), ...next];
    if (resetFi) fi = played.length;
  }
  resetFi = false;
  if (fi >= items.length) fi = 0;
  renderFlow(true);
}
function renderFlow(rebuild) {
  const flow = $('#flow');
  if (rebuild) {
    flow.innerHTML = items.map((it, i) => `<div class="card glass" data-i="${i}"><img class="art" ${it.art ? `src="${esc(it.art)}"` : ''} alt=""><div class="t">${esc(it.title)}</div><div class="a">${esc(it.artist)}${it.year ? ' · ' + it.year : ''}</div>${it.kind === 'now' ? '<span class="badge">NOW</span>' : it.role === 'next' ? `<span class="badge next">${it.qi === 0 ? 'NEXT' : '+' + (it.qi + 1)}</span><div class="playov">${ICON.play}</div>` : it.role === 'played' ? `<span class="badge played">PLAYED</span><div class="playov">${ICON.play}</div>` : `<div class="playov">${ICON.play}</div>`}</div>`).join('');
  }
  const cards = flow.children;
  for (let i = 0; i < cards.length; i++) {
    const o = i - fi, a = Math.abs(o), sgn = Math.sign(o);
    const c = cards[i];
    if (a > 5) { c.style.visibility = 'hidden'; c.style.opacity = 0; continue; }
    c.style.visibility = '';
    const x = o === 0 ? 0 : sgn * (205 + (a - 1) * 78);
    c.style.transform = o === 0 ? 'translate3d(0,0,70px) scale(1.1)' : `translate3d(${x}px,8px,${-70 - a * 70}px) rotateY(${-sgn * 44}deg) scale(.9)`;
    c.style.zIndex = 100 - a;
    c.style.setProperty('--cd', (0.25 + a * 0.35).toFixed(2));
    c.style.opacity = a > 4 ? 0 : 1 - a * 0.1;
    c.classList.toggle('center', o === 0); c.classList.toggle('far', a >= 2);
  }
  const n = Math.min(8, items.length), dots = $('#dots');
  const page = items.length <= 8 ? fi : Math.round(fi / Math.max(1, items.length - 1) * (n - 1));
  dots.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i === page ? 'on' : ''}" data-d="${i}"></i>`).join('');
  const it = items[fi];
  $('#flowLabel').textContent = browsing ? `${browsing.name} · back to your queue` : !it ? '' : it.kind === 'now' ? (S.queue.length ? `${S.queue.length} songs up next` : 'Now playing')
    : it.role === 'next' ? (it.qi === 0 ? 'Next up — click to play' : `In ${it.qi + 1} songs — click to jump`) : 'Played — click to play again';
  renderDial(); renderPearl();
  requestAnimationFrame(placeFrost);
}
$('#flowLabel').onclick = () => { if (browsing) { browsing = null; resetFi = true; buildItems(); } };
$('#dots').onclick = (e) => { const d = e.target.dataset.d; if (d == null) return; const n = Math.min(8, items.length); fi = items.length <= 8 ? +d : Math.round(+d / (n - 1) * (items.length - 1)); renderFlow(); };
function activate(i) {
  const it = items[i]; if (!it) return;
  if (i !== fi) { fi = i; renderFlow(); return; }
  if (it.kind === 'now') ab.control('playpause');
  else if (it.role === 'next') act(ab.skipTo(it.qi + 1), `Skipping to ${it.title}`);
  else act(ab.playItem(it), `Playing ${it.title}`);
}
$('#flow').addEventListener('click', (e) => { const c = e.target.closest('.card'); if (c) activate(+c.dataset.i); });
function renderDial() {
  const it = items[fi] || nowItem();
  const disc = $('#dial .dial-disc img'); if (it.art) disc.src = it.art; else disc.removeAttribute('src');
  $('#dial .dial-label b').textContent = it.title; $('#dial .dial-label span').textContent = it.artist;
  $('#dial .dial-orbit').innerHTML = items.slice(0, 10).map((x, i) => {
    if (i === fi) return '';
    const ang = (-60 + (i - fi) * 18) * Math.PI / 180, r = 192;
    return `<img data-i="${i}" ${x.art ? `src="${esc(x.art)}"` : ''} title="${esc(x.title)}" style="left:${145 + Math.cos(ang) * r - 23}px;top:${145 + Math.sin(ang) * r - 23}px">`;
  }).join('');
}
$('#dial').addEventListener('click', (e) => { const im = e.target.closest('[data-i]'); if (im) activate(+im.dataset.i); else if (e.target.closest('.dial-disc')) activate(fi); });
function renderPearl() {
  const box = $('#pearl');
  const from = Math.max(0, fi - 3), to = Math.min(items.length, fi + 4);
  let h = '';
  for (let i = from; i < to; i++) h += `<img data-i="${i}" class="${i === fi ? 'center' : ''}" ${items[i].art ? `src="${esc(items[i].art)}"` : ''}>`;
  const it = items[fi];
  box.innerHTML = h + (it ? `<div class="pearl-label"><b>${esc(it.title)}</b><span>${esc(it.artist)}</span></div>` : '');
}
$('#pearl').addEventListener('click', (e) => { const im = e.target.closest('[data-i]'); if (im) activate(+im.dataset.i); });
let wheelLock = 0;
$('#center').addEventListener('wheel', (e) => {
  const now = performance.now(); if (now - wheelLock < 120) return; wheelLock = now;
  fi = Math.max(0, Math.min(items.length - 1, fi + Math.sign(e.deltaY || e.deltaX))); renderFlow();
}, { passive: true });

// ------------------------------------------------------------------ bar
function updateLyrBtn() {
  const has = !!(S.lyrics?.synced && S.lyrics.lines?.length);
  $('#lyrBtn').classList.toggle('na', !!S.media.title && !has);
  $('#lyrBtn').title = has ? 'Show synced lyrics' : 'No synced lyrics for this song';
}
function renderNowPlaying() {
  const m = S.media, has = !!m.title;
  document.body.classList.toggle('empty', !has);
  document.body.classList.toggle('playing', isPlaying());
  $('#npTitle').textContent = has ? m.title : 'Nothing playing';
  $('#npSub').textContent = has ? [m.artist, m.album].filter(Boolean).join(' — ') : (S.spotify.connected ? 'Press play in Spotify' : 'Open Spotify and press play');
  const art = $('#npArt'); if (S.art?.data && has) art.src = S.art.data; else art.removeAttribute('src');
  $('#playIcon').innerHTML = isPlaying() ? '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>' : '<path d="M8 5v14l11-7z"/>';
  $('#tDur').textContent = fmt(m.duration || 0);
  $('#shufBtn').classList.toggle('on', !!m.shuffle);
  $('#repBtn').classList.toggle('on', m.repeat && m.repeat !== 'off');
  $('#repBtn').classList.toggle('one', m.repeat === 'track');
  $('#likeBtn').classList.toggle('on', !!S.liked);
  $('#likeBtn').style.display = S.spotify.connected && has ? '' : 'none';
  $('#srcBtn').classList.toggle('off', !has);
  $('#srcBtn').title = S.spotify.connected ? (m.device ? `Spotify · ${m.device}` : 'Spotify (connected)') : 'Spotify (not connected — using Windows media controls)';
  $('#connectBtn').classList.toggle('hidden', !!S.spotify.connected);
  if (m.volume != null && !volDragging) setVolUI(m.volume);
  $('#shufBtn').style.display = $('#repBtn').style.display = $('#volBtn').parentElement.style.display = S.spotify.connected ? '' : 'none';
}
$('#prevBtn').onclick = () => ab.control('prev');
$('#nextBtn').onclick = () => ab.control('next');
$('#playBtn').onclick = () => ab.control('playpause');
$('#shufBtn').onclick = () => ab.control('shuffle');
$('#repBtn').onclick = () => ab.control('repeat');
$('#srcBtn').onclick = () => ab.openInService({ uri: S.media.uri || 'spotify:' });
$('#likeBtn').onclick = async () => { const v = await act(ab.toggleLike()); if (v != null) { S.liked = v; renderNowPlaying(); toast(v ? 'Saved to Liked Songs' : 'Removed from Liked Songs'); } };
$('#lyrBtn').onclick = () => {
  const on = !S.settings.lyrics.enabled;
  ab.setSettings({ lyrics: { enabled: on } });
  if (on && S.media.title && !(S.lyrics?.synced && S.lyrics.lines?.length)) toast(S.lyrics ? 'Only unsynced lyrics exist for this song' : 'No synced lyrics found for this song');
};
$('#connectBtn').onclick = () => ab.openSettings('spotify');

// scrubbing
let seekPreview = null;
const prog = $('#prog');
prog.addEventListener('pointerdown', (e) => {
  if (!(S.media.duration > 0)) return;
  prog.setPointerCapture(e.pointerId); prog.classList.add('drag');
  const upd = (ev) => { const r = prog.getBoundingClientRect(); seekPreview = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * S.media.duration; };
  upd(e);
  prog.onpointermove = upd;
  prog.onpointerup = () => { prog.onpointermove = prog.onpointerup = null; prog.classList.remove('drag'); ab.control('seek', { pos: seekPreview }); setTimeout(() => (seekPreview = null), 600); };
});
// volume
let volDragging = false, volT = 0;
function setVolUI(v) { const el = $('#vol'); el.value = v; el.style.setProperty('--v', v + '%'); }
$('#volBtn').onclick = (e) => { e.stopPropagation(); $('#volPop').classList.toggle('hidden'); placeFrost(); };
$('#vol').addEventListener('input', (e) => {
  volDragging = true; setVolUI(+e.target.value);
  clearTimeout(volT); volT = setTimeout(() => { ab.control('volume', { value: +e.target.value }); volDragging = false; }, 180);
});

function closeMenus(except) { for (const m of document.querySelectorAll('.menu, #volPop')) if (m !== except) m.classList.add('hidden'); }
addEventListener('mousedown', (e) => { if (!e.target.closest('.menu, #volPop, #moreBtn, #plMenuBtn, #volBtn')) closeMenus(); });
$('#moreBtn').onclick = (e) => {
  e.stopPropagation();
  const m = $('#moreMenu'); closeMenus(m);
  const has = !!S.media.title;
  const lyr = !!(S.lyrics?.synced && S.settings.lyrics.enabled);
  m.innerHTML = `${has ? `<button data-a="open">Open in Spotify</button><hr>` : ''}
    ${lyr ? `<div class="lbl">Lyrics timing · ${((S.settings.lyrics.offset || 0) / 1000).toFixed(2)} s</div>
    <button data-a="early">Lyrics earlier (−0.25 s)</button><button data-a="late">Lyrics later (+0.25 s)</button><hr>` : ''}
    <button data-a="edit">${document.body.classList.contains('edit') ? 'Done arranging' : 'Arrange widgets'}</button><button data-a="resetpos">Reset positions</button><button data-a="settings">Settings…</button>`;
  m.classList.toggle('hidden');
  m.onclick = async (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const a = b.dataset.a; m.classList.add('hidden');
    if (a === 'open') ab.openInService({ uri: S.media.uri || '' });
    if (a === 'early' || a === 'late') await ab.setLyricsOffset((S.settings.lyrics.offset || 0) + (a === 'late' ? 250 : -250));
    if (a === 'edit') document.body.classList.toggle('edit');
    if (a === 'resetpos') ab.setSettings({ player: { layout: { clock: {}, playlist: {}, center: {}, bar: {}, lyrics: {} } } });
    if (a === 'settings') ab.openSettings();
  };
};

// ------------------------------------------------------------------ search (Spotify)
const sBox = $('#search'), sInput = $('#sInput'), sBody = $('#sBody');
let sRes = null;
function openSearch() { sBox.classList.remove('hidden'); ab.stageFocus(); requestAnimationFrame(placeFrost); setTimeout(() => sInput.focus(), 60); renderSearchEmpty(); }
function closeSearch() { sBox.classList.add('hidden'); }
function renderSearchEmpty() { if (!sInput.value.trim()) sBody.innerHTML = `<p class="s-empty">${S.spotify.connected ? 'Search songs, albums and artists — they play right in Spotify.' : 'Connect Spotify to search and play from here.'}</p>`; }
$('#searchBtn').onclick = openSearch;
$('#sClose').onclick = closeSearch;
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeSearch(); closeMenus(); document.body.classList.remove('edit'); }
  if (e.key === ' ' && !sBox.contains(document.activeElement)) { e.preventDefault(); ab.control('playpause'); }
});
let sTimer = 0, sSeq = 0;
sInput.addEventListener('input', () => {
  clearTimeout(sTimer);
  sTimer = setTimeout(async () => {
    const q = sInput.value.trim(); const seq = ++sSeq;
    if (!q) { renderSearchEmpty(); return; }
    let r; try { r = await ab.search(q); } catch { sBody.innerHTML = '<p class="s-empty">Search is offline right now.</p>'; return; }
    if (seq !== sSeq) return;
    sRes = r;
    const tile = (x, i, k) => `<div class="tile ${k === 'artists' ? 'artist' : ''}" data-k="${k}" data-i="${i}"><img ${x.art ? `src="${esc(x.art)}"` : ''} alt=""><b>${esc(x.title)}</b><span>${esc(k === 'artists' ? 'Artist' : x.artist)}${x.year ? ' · ' + x.year : ''}</span></div>`;
    sBody.innerHTML =
      (r.songs.length ? `<h4>Songs</h4><ol class="pl-list" style="max-height:none;-webkit-mask-image:none;mask-image:none">${r.songs.slice(0, 6).map((x, i) => `<li class="row s-row" data-k="songs" data-i="${i}"><img ${x.art ? `src="${esc(x.art)}"` : ''} alt=""><div><b>${esc(x.title)}</b><span>${esc(x.artist)}</span></div><em>${fmt(x.duration)}</em><div class="acts" style="opacity:1">${x.uri ? `<button data-a="queue" title="Add to queue">${ICON.queue}</button>` : ''}<button data-a="play" title="Play">${ICON.play}</button></div></li>`).join('')}</ol>` : '') +
      (r.artists.length ? `<h4>Artists</h4><div class="s-grid">${r.artists.slice(0, 5).map((x, i) => tile(x, i, 'artists')).join('')}</div>` : '') +
      (r.albums.length ? `<h4>Albums</h4><div class="s-grid">${r.albums.map((x, i) => tile(x, i, 'albums')).join('')}</div>` : '') ||
      '<p class="s-empty">Nothing found.</p>';
  }, 260);
});
sBody.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-k]'); if (!el || !sRes) return;
  const x = sRes[el.dataset.k][+el.dataset.i];
  const a = ev.target.closest('button')?.dataset.a;
  if (el.dataset.k === 'artists') { openArtist({ id: x.id, name: x.title }); closeSearch(); return; }
  if (a === 'queue') { await act(ab.addToQueue(x.uri), `Added “${x.title}” to the queue`); return; }
  await act(ab.playItem(x), `Playing ${x.title}`);
});
async function openArtist(a) {
  if (!a?.name && !a?.id) return;
  const albums = await ab.artistAlbums(a).catch(() => []);
  if (!albums.length) { toast('No albums found'); return; }
  browsing = { name: a.name, albums }; fi = 0; buildItems();
  document.body.classList.remove('lyrics-on');
}

// ------------------------------------------------------------------ drag to reposition widgets
addEventListener('mousedown', (e) => {
  const mv = e.target.closest('.movable'); if (!mv || e.button !== 0) return;
  const edit = document.body.classList.contains('edit');
  if (!edit && e.target.closest('button, input, .row, .card, .prog, .menu, img, .dots, .tile, .flow, .pl-list')) return;
  const l = S.settings.player.layout?.[mv.dataset.id] || {};
  dragging = { el: mv, sx: e.clientX, sy: e.clientY, x: l.x || 0, y: l.y || 0, moved: false };
});
addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragging.sx, dy = e.clientY - dragging.sy;
  if (!dragging.moved && Math.hypot(dx, dy) < 5) return;
  dragging.moved = true; dragging.el.classList.add('dragging');
  dragging.el.style.setProperty('--dx', dragging.x + dx + 'px'); dragging.el.style.setProperty('--dy', dragging.y + dy + 'px');
});
addEventListener('mouseup', (e) => {
  if (!dragging) return;
  const d = dragging; dragging = null; d.el.classList.remove('dragging');
  if (!d.moved) return;
  ab.setSettings({ player: { layout: { [d.el.dataset.id]: { x: d.x + e.clientX - d.sx, y: d.y + e.clientY - d.sy } } } });
  setTimeout(placeFrost, 50);
});

// ------------------------------------------------------------------ animation loop (capped at 30 fps; transforms & opacity only)
const fill = $('#progFill'), knob = $('#progKnob'), glow = $('#beatGlow'), tCur = $('#tCur');
let lastFrame = 0, lastSec = -1, beatV = 0, lyrOn = false;
function frame(now) {
  requestAnimationFrame(frame);
  const fcap = S.cap ? Math.min(30, S.cap) : 30;
  if (now - lastFrame < 1000 / fcap - 1) return;
  lastFrame = now;
  // parallax (eased)
  const pOn = S.settings.player.parallax !== false, amt = (S.settings.player.parallaxAmount ?? 1) * 14;
  par.x += ((pOn ? par.tx : 0) - par.x) * 0.12; par.y += ((pOn ? par.ty : 0) - par.y) * 0.12;
  if (Math.abs(par.x - par.lx) > 0.002 || Math.abs(par.y - par.ly) > 0.002 || par.lx === undefined) {
    par.lx = par.x; par.ly = par.y;
    document.documentElement.style.setProperty('--px', (par.x * amt).toFixed(2) + 'px');
    document.documentElement.style.setProperty('--py', (par.y * amt).toFixed(2) + 'px');
  }
  const m = S.media, playing = isPlaying();
  const pos = seekPreview ?? positionNow();
  const f = m.duration > 0 ? Math.min(1, pos / m.duration) : 0;
  fill.style.transform = `scaleX(${f})`;
  knob.style.transform = `translateX(${f * prog.clientWidth}px)`;
  const sec = pos | 0; if (sec !== lastSec) { lastSec = sec; tCur.textContent = fmt(pos); }
  const ring = document.querySelector('#dial .prog'); if (ring && document.body.classList.contains('style-dial')) ring.style.strokeDashoffset = 590.6 * (1 - f);
  beatV += (((playing ? S.audio.beat : 0) || 0) - beatV) * 0.4;
  glow.style.opacity = (beatV * 0.8).toFixed(3);
  glow.style.transform = `scale(${(1 + beatV * 0.18).toFixed(3)})`;
  const eq = document.querySelectorAll('.eq i');
  if (eq.length) { const v = [S.audio.bass, S.audio.mid, S.audio.high]; eq.forEach((e, i) => { e.style.transform = `scaleY(${playing ? (0.25 + (v[i] || 0) * 0.75).toFixed(2) : 0.25})`; }); }
  lyricsTick();
  const on = !!(S.settings.lyrics.enabled && S.lyrics?.synced && S.lyrics.lines?.length && m.title && !browsing);
  if (on !== lyrOn) { lyrOn = on; document.body.classList.toggle('lyrics-on', on); }
}

// ------------------------------------------------------------------ wiring
let lastKey = null, plSig = '';
subscribe((what) => {
  if (what === 'settings') { applySettings(); makeFrost(); }
  if (what === 'palette') applyPaletteVars();
  if (what === 'cap') lastFrame = 0;
  if (what === 'media') {
    if (S.media.key !== lastKey) { lastKey = S.media.key; browsing = null; resetFi = true; buildItems(); }
    renderNowPlaying();
    const sig = `${S.media.key}|${S.media.status}|${S.media.device}`;
    if (sig !== plSig) { plSig = sig; renderPlaylist(); makeFrost(); }
  }
  if (what === 'art') { renderNowPlaying(); buildItems(); renderPlaylist(); makeFrost(); }
  if (what === 'lyrics') updateLyrBtn();

  if (what === 'queue' || what === 'recent') { renderPlaylist(); if (!browsing) { resetFi = true; buildItems(); } }
  if (what === 'liked' || what === 'spotify') { renderNowPlaying(); renderPlaylist(); }
});
applySettings();
lastKey = S.media.key;
renderNowPlaying(); renderPlaylist(); buildItems(); makeFrost();
if (plMode === 'playlists') ab.playlists().then(p => { playlists = p; renderPlaylist(); });
if (plMode === 'library') ab.libraryAll().then(l => { library = l; renderPlaylist(); });
requestAnimationFrame(frame);
