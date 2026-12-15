import { boot, S, subscribe, applyPaletteVars } from '../shared/core.js';
const ab = window.ab;
await boot();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const get = (path) => path.split('.').reduce((o, k) => o?.[k], S.settings);
const patchOf = (path, v) => path.split('.').reduceRight((acc, k) => ({ [k]: acc }), v);
async function set(path, v) { S.settings = await ab.setSettings(patchOf(path, v)); paintPreview(); }

const I = {
  home: '<path d="M3 11 12 4l9 7v9H3z"/>', edge: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 8h10M7 16h10"/>',
  player: '<rect x="3" y="14" width="18" height="6" rx="3"/><rect x="7" y="4" width="10" height="8" rx="2"/>',
  lyrics: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>', wall: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6"/>',
  disp: '<rect x="2" y="4" width="13" height="10" rx="1.5"/><rect x="14" y="8" width="8" height="8" rx="1.5"/><path d="M6 18h5"/>',
  src: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6l5-3z"/>', about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'
};
const PAGES = [['general', 'General', I.home], ['spotify', 'Spotify', I.src], ['edge', 'Edge light', I.edge], ['player', 'Desktop player', I.player], ['lyrics', 'Lyrics', I.lyrics],
  ['wallpaper', 'Live wallpaper', I.wall], ['displays', 'Displays', I.disp], ['about', 'About', I.about]];
let page = new URLSearchParams(location.search).get('page') || (S.spotify?.connected ? 'general' : 'spotify');
const nav = document.getElementById('nav'), main = document.getElementById('main');
nav.innerHTML = PAGES.map(([id, label, ic]) => `<button data-p="${id}"><svg class="i" viewBox="0 0 24 24">${ic}</svg>${label}</button>`).join('');
nav.onclick = (e) => { const b = e.target.closest('button'); if (b) { page = b.dataset.p; render(); } };

// ---------------------------------------------------------------- controls
const toggle = (path, label, sub) => `<div class="row"><div class="l"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div><button class="tog ${get(path) ? 'on' : ''}" data-tog="${path}"></button></div>`;
const slider = (path, label, min, max, step, unit = '', sub = '') => {
  const v = get(path); const pct = ((v - min) / (max - min) * 100).toFixed(1);
  return `<div class="row"><div class="l"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-range="${path}" style="--v:${pct}%"><span class="val">${(+v).toFixed(step < 1 ? 2 : 0)}${unit}</span></div>`;
};
const seg = (path, label, opts, sub = '') => `<div class="row"><div class="l"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div><div class="seg">${opts.map(([v, l]) => `<button data-seg="${path}" data-v="${v}" class="${String(get(path)) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
const text = (path, label, sub = '', type = 'text', ph = '') => `<div class="row"><div class="l"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div><input type="${type}" data-text="${path}" value="${esc(get(path))}" placeholder="${ph}"></div>`;

function preview() {
  return `<div class="preview" id="preview"><div class="ptime">${new Date().getHours() % 12 || 12}:${String(new Date().getMinutes()).padStart(2, '0')}</div>
  <div class="mini glass"><img id="pvArt" alt=""><div><b>${esc(S.media.title || 'Your song')}</b><span>${esc(S.media.artist || 'Press play')}</span></div></div><div class="glow"></div></div>`;
}
function paintPreview() {
  const pv = document.getElementById('preview'); if (!pv) return;
  pv.style.setProperty('--t', (S.settings.edge.thickness * 1.2) + 'px');
  pv.style.setProperty('--g', S.settings.edge.enabled ? Math.min(1, S.settings.edge.glow) : 0.08);
  if (S.art?.data) { pv.style.backgroundImage = `linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)), url("${S.art.data}")`; document.getElementById('pvArt').src = S.art.data; }
}

const pages = {
  general: () => `<h1>Light that <em>keeps time.</em></h1><p class="lead">Afterbeat follows Spotify and lights your desktop with it: the edge glows with the album’s colours and the beat, the glass player shows your queue, and lyrics rise as the song plays. It listens to the sound output only — never the microphone.</p>
    ${preview()}
    <div class="group">${toggle('edge.enabled', 'Edge light', 'Glow around your screen, coloured by the album and pushed by the beat')}
      ${toggle('player.enabled', 'Desktop player', 'Clock, playlist, album cover flow and the glass player bar')}
      ${toggle('lyrics.enabled', 'Synced lyrics', 'Lines rise onto your desktop as the song plays')}
      ${toggle('wallpaper.enabled', 'Live wallpaper', 'Music videos or moving album art behind your icons')}</div>
    <div class="group"><div class="row"><div class="l"><b>Accent colour</b><span>Album follows each cover; or pick one colour for everything</span></div>
      <div class="swatches">${[['album', ''], ['#ff4f9d', ''], ['#ff8a3d', ''], ['#ffd23d', ''], ['#42e695', ''], ['#3dc8ff', ''], ['#8b5cff', ''], ['#ffffff', '']].map(([c]) =>
        `<button data-accent="${c}" class="${c === 'album' ? 'album' : ''} ${S.settings.accent === c ? 'on' : ''}" style="${c !== 'album' ? `background:${c}` : ''}" title="${c === 'album' ? 'From the album' : c}"></button>`).join('')}</div></div>
      ${toggle('optimized', 'Optimized mode', 'Half-resolution light at 30 fps with fewer embers')}
      ${toggle('batterySaver', 'Lighter on battery', 'Switch to optimized mode automatically when unplugged')}
      ${seg('performance.coveredFps', 'When an app or game covers a screen', [['30', '30 fps'], ['15', '15 fps'], ['5', 'Nearly paused'], ['-1', 'Full speed']], 'Only that screen slows down; the other keeps its full frame rate')}
      ${toggle('launchAtLogin', 'Start with Windows', 'Glowing as soon as you sign in')}</div>`,
  edge: () => `<h1>Edge <em>light</em></h1><p class="lead">Kicks push it forward and quiet verses let it drift. Pause the song and it eases to a stop, then stops drawing altogether.</p>
    ${preview()}
    <div class="group"><div class="row"><div class="l"><b>Mood</b><span>One-click presets — fine-tune everything below</span></div>
      <div class="seg">${[['calm', 'Calm'], ['ambient', 'Ambient'], ['vivid', 'Vivid'], ['party', 'Party']].map(([k, l]) => `<button data-preset="${k}">${l}</button>`).join('')}</div></div></div>
    <div class="group">${seg('edge.style', 'Style', [['flow', 'Flow'], ['pulse', 'Pulse'], ['aurora', 'Aurora'], ['solid', 'Solid']])}
      ${seg('edge.color', 'Colours', [['album', 'Album'], ['pastel', 'Soft pastel'], ['mono', 'One colour'], ['warm', 'Warm candle'], ['moon', 'Moonlight']])}
      ${slider('edge.react', 'Beat reaction', 0, 1.5, 0.05, '×', '0 = steady, soothing light that ignores the beat')}
      ${slider('edge.flicker', 'Shimmer', 0, 1, 0.05, '', 'Flame-like flicker along the edge')}
      ${slider('edge.speed', 'Colour flow speed', 0, 3, 0.05, '×')}
      ${slider('edge.softness', 'Softness', 0.5, 2.5, 0.05, '×', 'A wider, gentler glow')}
      ${slider('edge.saturation', 'Colour intensity', 0.3, 1.6, 0.05, '×')}
      ${toggle('edge.breathe', 'Breathing', 'The glow slowly swells and fades, like breathing')}
      ${slider('edge.thickness', 'Thickness', 8, 80, 1, 'px')}
      ${slider('edge.glow', 'Glow', 0.2, 1.6, 0.05, '×')}
      ${slider('edge.sensitivity', 'Beat sensitivity', 0.3, 2, 0.05, '×', 'How hard the music pushes the light')}
      ${slider('edge.corners', 'Corner radius', 0, 60, 1, 'px', 'Match your display’s rounded corners')}
      ${toggle('edge.sparks', 'Embers', 'Sparks drift in from the edge on every kick')}
      ${slider('edge.embers', 'Ember amount', 0.1, 2, 0.05, '×')}
      ${toggle('edge.idleFade', 'Rest in silence', 'Fade out and stop drawing when nothing plays')}
      ${toggle('edge.stepAside', 'Step aside for full screen', 'Hide while a game, video or presentation is full screen')}</div>
    <div class="group">${seg('edge.eq', 'Equalizer', [['off', 'Off'], ['bottom', 'Along the bottom'], ['mirror', 'Top and bottom']], 'Spectrum bars in the album colours')}
      ${slider('edge.eqBars', 'Bars', 16, 96, 1, '')}
      ${slider('edge.eqHeight', 'Height', 30, 260, 1, 'px')}</div>`,
  player: () => `<h1>A player that <em>lives on your desktop.</em></h1><p class="lead">Drag any widget to move it (or use ••• → Arrange widgets). Search plays right where you listen.</p>
    <div class="group">${toggle('player.parallax', 'Floating with the cursor', 'The queue, cards, clock and buttons drift gently as you move the mouse')}
      ${slider('player.parallaxAmount', 'Float amount', 0.2, 2.5, 0.05, '×')}</div>
    <div class="group">${seg('player.style', 'Player style', [['albums', 'Albums'], ['dial', 'Dial'], ['pearl', 'Pearl']], 'Albums is the glass cover flow; Dial spins the record; Pearl strings the covers')}
      ${seg('player.pin', 'Window layer', [['desktop', 'On the desktop'], ['top', 'Always on top']], 'On the desktop keeps it behind your windows')}
      ${slider('player.scale', 'Size', 0.6, 1.5, 0.05, '×')}
      ${toggle('player.clock', 'Clock')}
      ${toggle('player.showPlaylist', 'Playlist', 'Continue Playing, Favorites and your own music')}
      ${toggle('player.showCoverflow', 'Album cover flow', 'The artist’s albums in glass')}
      <div class="row"><div class="l"><b>Show on display</b></div><select data-select="player.display">${S.displays.map(d => `<option value="${d.id}" ${String(get('player.display') ?? '') === String(d.id) || (!get('player.display') && d.primary) ? 'selected' : ''}>${esc(d.label || 'Display')} ${d.bounds.width}×${d.bounds.height}${d.primary ? ' (main)' : ''}</option>`).join('')}</select></div>
      <div class="row"><div class="l"><b>Positions</b><span>Put every widget back where it started</span></div><button class="btn" data-act="resetLayout">Reset</button></div></div>
    <div class="group"><div class="row"><div class="l"><b>Your own songs</b><span>${S.settings.library.folders.length ? S.settings.library.folders.map(esc).join('<br>') : 'Add a folder and Afterbeat plays it — the light, lyrics and wallpaper follow.'}</span></div><button class="btn" data-act="addFolder">Add folder…</button></div></div>`,
  lyrics: () => `<h1>Lyrics, <em>right on time.</em></h1><p class="lead">Time-synced lyrics come from LRCLIB, an open lyrics database. Songs without synced lyrics show plain text or nothing.</p>
    <div class="group">${toggle('lyrics.enabled', 'Show lyrics')}
      ${seg('lyrics.style', 'Style', [['rise', 'Rise'], ['karaoke', 'Karaoke'], ['stack', 'Stack']], 'Rise: word by word · Karaoke: a sweep across the line · Stack: a scrolling list')}
      ${seg('lyrics.font', 'Typeface', [['Fraunces', 'Serif'], ['Funnel Display', 'Display'], ['Inter', 'Clean'], ['Big Shoulders Display', 'Condensed']])}
      ${slider('lyrics.size', 'Size', 28, 120, 1, 'px')}
      ${seg('lyrics.position', 'Position', [['upper', 'Upper'], ['center', 'Center'], ['lower', 'Lower']])}
      ${slider('lyrics.offset', 'Timing offset', -3000, 3000, 50, 'ms', 'Positive shows lines later')}</div>`,
  wallpaper: () => `<h1>Wallpaper that <em>plays along.</em></h1><p class="lead">While a song plays, its video or moving artwork becomes your wallpaper, then melts back into yours.</p>
    <div class="group">${toggle('wallpaper.enabled', 'Live wallpaper')}
      ${seg('wallpaper.mode', 'When there’s no video', [['ambient', 'Moving album art'], ['video-only', 'Keep my wallpaper']])}
      ${slider('wallpaper.dim', 'Dim', 0, 0.9, 0.05, '', 'Darkens the wallpaper so the light and lyrics stand out')}
      ${slider('wallpaper.blur', 'Blur', 0, 30, 1, 'px')}</div>
    <div class="group"><div class="row"><div class="l"><b>Video folder</b><span>${esc(S.settings.wallpaper.localFolder || 'Put music videos here (MP4/WebM). Files are matched to songs by name.')}</span></div><button class="btn" data-act="videoFolder">Choose…</button></div>
      ${toggle('wallpaper.youtube', 'Play the music video when available', 'The song’s official video plays as your wallpaper, muted and in sync with Spotify (needs the free key below)')}
      ${text('wallpaper.youtubeKey', 'YouTube Data API key', 'Free from Google Cloud Console → APIs → YouTube Data API v3. Stays on this PC.', 'password', 'AIza…')}</div>`,
  displays: () => `<h1>Every screen, <em>or just one.</em></h1><p class="lead">Light each display on its own. Keep the one you work on calm and let the other one glow.</p>
    <div class="group"><div class="displays">${S.displays.map(d => {
      const c = S.settings.displays[d.id] || { edge: true, wallpaper: true };
      return `<div class="disp"><div class="scr ${c.edge !== false ? 'lit' : ''}"></div><b>${esc(d.label || 'Display')}${d.primary ? ' · main' : ''}</b><div style="font-size:12px;color:var(--text-dim)">${d.bounds.width} × ${d.bounds.height}</div>
        <div class="row"><div class="l"><b>Light</b></div><button class="tog ${c.edge !== false ? 'on' : ''}" data-disp="${d.id}" data-k="edge"></button></div>
        <div class="row"><div class="l"><b>Wallpaper</b></div><button class="tog ${c.wallpaper !== false ? 'on' : ''}" data-disp="${d.id}" data-k="wallpaper"></button></div></div>`;
    }).join('')}</div></div>`,
  spotify: () => {
    const st = S.spotify || {};
    return `<h1>Linked to <em>Spotify.</em></h1><p class="lead">Afterbeat follows only the Spotify app. Connect your account to see your real queue, recently played songs and playlists, like songs, and search and play right from the desktop.</p>
    <div class="group">
      <div class="row"><div class="l"><b>${st.connected ? 'Connected' : 'Not connected'}</b><span>${st.connected ? 'Queue, likes, search and controls go straight through your Spotify account.' : 'Without connecting, Afterbeat still follows Spotify through Windows’ media controls (song, artwork, play/pause).'}</span></div>
        ${st.connected ? '<button class="btn" data-act="spLogout">Disconnect</button>' : `<button class="btn primary" data-act="spLogin" ${S.settings.spotify?.clientId ? '' : 'disabled style="opacity:.5"'}>Connect Spotify</button>`}</div>
      ${text('spotify.clientId', 'Client ID', 'From your Spotify developer app (steps below). Stays on this PC.', 'text', '32-character Client ID')}
      ${seg('source', 'Follow', [['spotify', 'Spotify only'], ['auto', 'Any app']], 'Spotify only ignores browsers, videos and ads')}
    </div>
    <div class="group"><div class="row"><div class="l"><b>One-time setup (2 minutes)</b><span>
      1. Open <a href="#" data-act="spDash">developer.spotify.com/dashboard</a> and log in with your Spotify account (Premium is required by Spotify for this).<br>
      2. Create app → any name → Redirect URI: <code id="redir" style="user-select:text">${esc(st.redirect || 'http://127.0.0.1:8898/callback')}</code> <a href="#" data-act="copyRedir">copy</a><br>
      3. Tick “Web API”, save, then copy the Client ID into the box above and press Connect.</span></div></div></div>
    <p class="note">Afterbeat uses Spotify’s official Web API with PKCE login (no password or secret is stored). Your sign-in token is encrypted with Windows’ data protection.</p>`;
  },
  about: () => `<h1>Afterbeat <em>1.0</em></h1><p class="lead">A personal Windows recreation of the iBaila experience. Edge light, glass player, synced lyrics and live wallpaper.</p>
    <div class="group"><div class="row"><div class="l"><b>Lyrics</b><span>LRCLIB — lrclib.net (open, community time-synced lyrics)</span></div></div>
      <div class="row"><div class="l"><b>Catalog & artwork</b><span>Apple iTunes Search API</span></div></div>
      <div class="row"><div class="l"><b>Audio</b><span>Windows system-audio loopback (WASAPI via Chromium). No microphone.</span></div></div>
      <div class="row"><div class="l"><b>Reset</b><span>Restore every setting to its default</span></div><button class="btn" data-act="reset">Reset all</button></div>
      <div class="row"><div class="l"><b>Quit Afterbeat</b><span>Turns off the light, player and wallpaper until you start it again</span></div><button class="btn" data-act="quit">Quit</button></div></div>`
};

function render() {
  for (const b of nav.children) b.classList.toggle('on', b.dataset.p === page);
  main.innerHTML = `<section data-page class="on">${pages[page]()}</section>`;
  paintPreview();
}

function alertNote(msg) { const n = document.createElement('p'); n.className = 'note'; n.style.color = '#ff8a8a'; n.textContent = 'Spotify: ' + msg; main.querySelector('section .group')?.before(n); }
const PRESETS = {
  calm:    { style: 'solid', color: 'pastel', react: 0, flicker: 0, speed: 0.3, softness: 1.8, glow: 0.7, saturation: 0.9, breathe: true, sparks: false, embers: 0.3, eq: 'off' },
  ambient: { style: 'aurora', color: 'album', react: 0.35, flicker: 0.3, speed: 0.6, softness: 1.5, glow: 0.9, saturation: 1.1, breathe: true, sparks: true, embers: 0.4 },
  vivid:   { style: 'flow', color: 'album', react: 1, flicker: 1, speed: 1, softness: 1, glow: 1, saturation: 1.3, breathe: false, sparks: true, embers: 1 },
  party:   { style: 'pulse', color: 'album', react: 1.5, flicker: 1, speed: 2, softness: 1.1, glow: 1.3, saturation: 1.5, breathe: false, sparks: true, embers: 2, eq: 'bottom' }
};
main.addEventListener('click', async (e) => {
  const pr = e.target.closest('[data-preset]');
  if (pr) { S.settings = await ab.setSettings({ edge: PRESETS[pr.dataset.preset] }); render(); return; }
  const t = e.target.closest('[data-tog],[data-seg],[data-accent],[data-act],[data-disp]'); if (!t) return;
  if (t.dataset.tog) { await set(t.dataset.tog, !get(t.dataset.tog)); t.classList.toggle('on', !!get(t.dataset.tog)); }
  else if (t.dataset.seg) { const v = t.dataset.v; await set(t.dataset.seg, /^-?\d+$/.test(v) && t.dataset.seg.startsWith('performance') ? +v : v); render(); }
  else if (t.dataset.accent) { await set('accent', t.dataset.accent); applyPaletteVars(); render(); }
  else if (t.dataset.disp) {
    const id = t.dataset.disp, k = t.dataset.k; const cur = S.settings.displays[id] || { edge: true, wallpaper: true };
    await set('displays', { ...S.settings.displays, [id]: { ...cur, [k]: cur[k] === false } }); render();
  } else if (t.dataset.act === 'resetLayout') { await set('player.layout', { clock: {}, playlist: {}, center: {}, bar: {}, lyrics: {} }); }
  else if (t.dataset.act === 'addFolder') { const f = await ab.pickFolder(); if (f) { await ab.scanLibrary(f); S.settings = (await ab.init()).settings; render(); } }
  else if (t.dataset.act === 'videoFolder') { const f = await ab.pickFolder(); if (f) { await set('wallpaper.localFolder', f); render(); } }
  else if (t.dataset.act === 'quit') { ab.quit(); }
  else if (t.dataset.act === 'spLogin') { t.textContent = 'Waiting for Spotify…'; const r = await ab.spotifyLogin(); S.spotify = await ab.spotifyStatus(); render(); if (!r.ok) alertNote(r.error); }
  else if (t.dataset.act === 'spLogout') { S.spotify = await ab.spotifyLogout(); render(); }
  else if (t.dataset.act === 'spDash') { e.preventDefault(); ab.openInService({ uri: 'https://developer.spotify.com/dashboard' }); }
  else if (t.dataset.act === 'copyRedir') { e.preventDefault(); navigator.clipboard.writeText(document.getElementById('redir').textContent); t.textContent = 'copied'; }
  else if (t.dataset.act === 'reset') { S.settings = await ab.resetSettings(); render(); }
});
main.addEventListener('input', (e) => {
  const r = e.target.closest('[data-range]'); if (!r) return;
  const min = +r.min, max = +r.max; r.style.setProperty('--v', ((r.value - min) / (max - min) * 100) + '%');
  r.nextElementSibling.textContent = (+r.value).toFixed(+r.step < 1 ? 2 : 0) + (r.nextElementSibling.textContent.replace(/[-\d.]+/, '') || '');
  clearTimeout(r._t); r._t = setTimeout(() => set(r.dataset.range, +r.value), 60);
});
main.addEventListener('change', async (e) => {
  const s = e.target.closest('[data-select]'); if (s) { if (s.dataset.select === 'source') ab.setSource(s.value); await set(s.dataset.select, s.value); }
  const tx = e.target.closest('[data-text]'); if (tx) { await set(tx.dataset.text, tx.value.trim()); if (tx.dataset.text === 'spotify.clientId') { S.spotify = await ab.spotifyStatus(); render(); } }
});

function nowPlaying() {
  document.getElementById('nowTitle').textContent = S.media.title || 'Nothing playing';
  document.getElementById('nowSub').textContent = S.media.title ? `${S.media.artist} · ${S.media.sourceName || ''}` : 'Press play anywhere';
  const img = document.getElementById('nowArt'); if (S.art?.data) img.src = S.art.data;
}
ab.onSettingsPage?.((p) => { page = p; render(); });
subscribe((w) => { if (w === 'spotify' && page === 'spotify') render(); if (w === 'palette') applyPaletteVars(); if (w === 'media' || w === 'art') { nowPlaying(); paintPreview(); } });
applyPaletteVars(); nowPlaying(); render();
