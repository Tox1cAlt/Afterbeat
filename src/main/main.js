// Afterbeat — main process
// Windows: engine (hidden, audio analysis + palette + local playback), edge (one per display, click-through),
// stage (desktop player), wallpaper (one per display, behind the desktop icons), settings.
'use strict';

const {
  app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, protocol, net,
  session, desktopCapturer, powerMonitor, shell, dialog
} = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const store = require('./store');
const services = require('./services');
const library = require('./library');
const spotify = require('./spotify');

const DEV = process.argv.includes('--dev');
const DEVTOOLS = process.argv.includes('--devtools');
const ROOT = path.join(__dirname, '..', '..');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('com.mohammad.afterbeat');
// Keep animations smooth even when windows are occluded / in the background.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([
  { scheme: 'afterbeat', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

// ---------------------------------------------------------------- state
const W = { engine: null, stage: null, settings: null, edges: new Map(), walls: new Map() };
let tray = null;
let helper = null;
let quitting = false;
const state = {
  media: { status: 'Stopped', title: '', artist: '', album: '', position: 0, duration: 0, updated: Date.now(), sessions: [] },
  art: null, artKey: '', palette: null, lyrics: null, albums: [], video: null,
  fullscreen: false, battery: false, localPlaying: false,
  queue: [], recent: [], liked: false, spotify: { clientId: false, connected: false }
};

function allWindows() {
  return [W.engine, W.stage, W.settings, ...W.edges.values(), ...W.walls.values()].filter(w => w && !w.isDestroyed());
}
function broadcast(ch, data, except) {
  for (const w of allWindows()) if (w !== except) w.webContents.send(ch, data);
}
function pageURL(name) { return `afterbeat://app/src/renderer/${name}/${name}.html`; }
const preload = path.join(__dirname, 'preload.js');

// ---------------------------------------------------------------- helper (GSMTC + Win32)
function helperPath() {
  return path.join(__dirname, 'helper.ps1').replace('app.asar', 'app.asar.unpacked');
}
function startHelper() {
  if (process.platform !== 'win32') { console.warn('[helper] Windows only — media detection disabled'); return; }
  helper = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helperPath()],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, AFTERBEAT_PID: String(process.pid) } });
  let buf = '';
  helper.stdout.setEncoding('utf8');
  helper.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      if (DEV) console.log('[helper]', line.length > 600 ? line.slice(0, 200) + ` …(${line.length} chars)` : line);
      try { onHelper(JSON.parse(line)); } catch (e) { if (DEV) console.log('[helper:bad]', line.slice(0, 200)); }
    }
  });
  helper.stderr.on('data', d => DEV && console.error('[helper:err]', d.toString()));
  helper.on('exit', code => {
    helper = null;
    if (!quitting) { console.warn('[helper] exited', code, '— restarting'); setTimeout(startHelper, 2000); }
  });
  sendHelper({ cmd: 'source', id: store.get().source || 'spotify' });
}
function sendHelper(obj) { if (helper && helper.stdin.writable) helper.stdin.write(JSON.stringify(obj) + '\n'); }

function onHelper(msg) {
  switch (msg.type) {
    case 'media': {
      if (spotify.isConnected()) {
        // The Web API is the source of truth; Windows' media events just tell us *when* to look (instant reaction).
        const sig = `${msg.key}|${msg.status}`;
        if (sig !== state.helperSig) { state.helperSig = sig; spotify.kick(120); }
        state.sessions = msg.sessions || [];
        return;
      }
      setMedia({ ...msg, via: 'windows' });
      break;
    }
    case 'art':
      if (spotify.isConnected()) return;
      state.artKey = msg.key; state.art = msg.data || null;
      if (DEV) console.log('[art]', msg.key, state.art ? `${state.art.length} chars` : 'none — looking up');
      if (!state.art) fallbackArt(msg.key);
      else broadcast('art', { key: msg.key, data: state.art });
      break;
    case 'fullscreen':
      state.fullscreen = !!msg.busy; applyEdgeVisibility(); broadcast('env', envState());
      break;
    case 'covered': state.covered = msg.monitors || ''; applyCaps(); break;
    case 'error': if (DEV) console.warn('[helper]', msg.msg); break;
  }
}

function setMedia(m) {
  const prevKey = state.media.key;
  state.media = { ...m, sessions: m.sessions?.length ? m.sessions : (state.sessions || []), receivedAt: Date.now() };
  broadcast('media', state.media);
  if (m.key && m.key !== prevKey && m.title) {
    if (m.via === 'api') loadArtFromUrl(m.key, m.artUrl);
    onTrackChanged();
  }
  if (!m.title && state.art) { state.art = null; state.artKey = ''; broadcast('art', null); }
  updateTrayTooltip();
}

async function inlineImage(url) {
  try { const r = await net.fetch(url); const b = Buffer.from(await r.arrayBuffer()); return `data:${r.headers.get('content-type') || 'image/jpeg'};base64,${b.toString('base64')}`; }
  catch { return url; }
}
async function loadArtFromUrl(key, url) {
  state.artKey = key;
  const data = url ? await inlineImage(url) : null;
  if (state.artKey !== key) return;
  state.art = data; broadcast('art', data ? { key, data } : null);
}

function onSpotify(ev, data) {
  if (DEV && ev !== 'media') console.log('[spotify]', ev, Array.isArray(data) ? `${data.length} items` : JSON.stringify(data)?.slice(0, 160));
  switch (ev) {
    case 'media': setMedia(data); break;
    case 'queue': state.queue = data; broadcast('queue', data); break;
    case 'recent': state.recent = data; broadcast('recent', data); break;
    case 'liked': if (data.uri === state.media.uri) { state.liked = data.liked; broadcast('liked', data); } break;
    case 'status': state.spotify = data; broadcast('spotify', data); break;
  }
}

async function fallbackArt(key) {
  // The art event can arrive before the matching media event, so read title/artist from the key.
  const [, title = '', artist = ''] = String(key || '').split('|');
  const url = await services.findArtwork(artist, title, state.media.key === key ? state.media.album : '').catch((e) => { if (DEV) console.log('[art] lookup failed', e.message); return null; });
  if (state.artKey !== key) return;
  if (DEV) console.log('[art] fallback', url);
  let data = url;
  // Inline it so every window can read its pixels (palette, tray icon) without CORS issues.
  if (url) data = await inlineImage(url);
  if (state.artKey !== key) return;
  state.art = data; broadcast('art', { key, data: state.art });
}

let trackSeq = 0;
async function onTrackChanged() {
  const seq = ++trackSeq;
  const m = state.media;
  state.lyrics = null; state.albums = []; state.video = null;
  broadcast('lyrics', null); broadcast('albums', []); broadcast('video', null);
  const s = store.get();
  const [lyrics, albums, video] = await Promise.all([
    s.lyrics.enabled ? services.fetchLyrics(m).catch(() => null) : null,
    (m.via === 'api' && m.artistId ? spotify.artistAlbums(m.artistId) : services.artistAlbums(services.normalize(m.artist, m.title).artist)).catch(() => []),
    s.wallpaper.enabled ? findVideo(m).catch(() => null) : null
  ]);
  if (seq !== trackSeq) return;
  state.lyrics = lyrics ? { key: m.key, ...lyrics } : null;
  state.albums = albums; state.video = video;
  if (DEV) console.log('[track]', m.title, '| lyrics:', lyrics ? (lyrics.synced ? 'synced' : 'plain') : 'none', '| albums:', albums.length, '| artistId:', m.artistId);
  broadcast('lyrics', state.lyrics); broadcast('albums', albums); broadcast('video', video);
}

async function findVideo(m) {
  const s = store.get().wallpaper;
  if (s.localFolder) {
    const local = library.matchVideo(s.localFolder, m.artist, m.title);
    if (local) return { kind: 'file', url: 'afterbeat://media/' + encodeURIComponent(local) };
  }
  if (s.youtube && s.youtubeKey) {
    const id = await services.youtubeVideo(s.youtubeKey, m.artist, m.title);
    if (id) return { kind: 'youtube', id };
  }
  return null;
}

// ---------------------------------------------------------------- windows
function logRenderer(name, win) {
  if (!DEV) return;
  win.webContents.on('console-message', (e) => {
    const lvl = e.level ?? 'info';
    console.log(`[${name}:${lvl}] ${e.message}`);
  });
  win.webContents.on('render-process-gone', (_e, d) => console.log(`[${name}] renderer gone`, d.reason));
}
function createEngine() {
  W.engine = new BrowserWindow({
    show: false, width: 400, height: 300, skipTaskbar: true,
    webPreferences: { preload, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  logRenderer('engine', W.engine);
  W.engine.loadURL(pageURL('engine'));
  if (DEVTOOLS) W.engine.webContents.openDevTools({ mode: 'detach' });
}

function displayCfg(id) {
  const s = store.get();
  return s.displays[id] || { edge: true, wallpaper: true };
}

function createEdge(display) {
  const b = display.bounds;
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true, frame: false, resizable: false, movable: false, focusable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: false, fullscreenable: false, enableLargerThanScreen: true, thickFrame: false,
    backgroundColor: '#00000000', show: false,
    webPreferences: { preload, backgroundThrottling: false, additionalArguments: [`--display=${display.id}`] }
  });
  win.setIgnoreMouseEvents(true);
  win.setBounds(b); // Windows clamps new windows to the work area; force the full display
  logRenderer('edge', win);
  win.loadURL(pageURL('edge') + `?display=${display.id}&w=${b.width}&h=${b.height}&sf=${display.scaleFactor}`);
  win.once('ready-to-show', () => { win.showInactive(); applyEdgeVisibility(); setTimeout(pinDesktopLayer, 200); });
  W.edges.set(display.id, win);
}

function createWallpaper(display) {
  const b = display.bounds;
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false,
    backgroundColor: '#000000', show: false, enableLargerThanScreen: true, thickFrame: false,
    webPreferences: { preload, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  win.setIgnoreMouseEvents(true);
  logRenderer('wall', win);
  win.loadURL(pageURL('wallpaper') + `?display=${display.id}`);
  win.once('ready-to-show', () => {
    win.showInactive();
    const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
    const px = screen.dipToScreenRect(null, b); // physical pixels, correct for mixed-DPI setups
    sendHelper({ cmd: 'wallpaper', hwnd, x: px.x, y: px.y, w: px.width, h: px.height });
  });
  W.walls.set(display.id, win);
}

function stageDisplay() {
  const id = store.get().player.display;
  return screen.getAllDisplays().find(d => String(d.id) === String(id)) || screen.getPrimaryDisplay();
}

function createStage() {
  const d = stageDisplay();
  const b = d.workArea;
  const s = store.get();
  W.stage = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true, frame: false, resizable: false, movable: false, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: s.player.pin === 'top', backgroundColor: '#00000000', show: false, fullscreenable: false,
    webPreferences: { preload, backgroundThrottling: false }
  });
  W.stage.setIgnoreMouseEvents(true, { forward: true });
  logRenderer('stage', W.stage);
  W.stage.loadURL(pageURL('stage'));
  W.stage.once('ready-to-show', () => { W.stage.showInactive(); pinStage(); });
  W.stage.on('blur', () => setTimeout(pinStage, 150));
  if (DEVTOOLS) W.stage.webContents.openDevTools({ mode: 'detach' });
}

function pinStage() {
  if (!W.stage || W.stage.isDestroyed()) return;
  const pin = store.get().player.pin;
  W.stage.setAlwaysOnTop(pin === 'top');
  if (pin === 'desktop' && !W.stage.isFocused()) {
    sendHelper({ cmd: 'bottom', hwnd: W.stage.getNativeWindowHandle().readBigUInt64LE(0).toString() });
  }
}

function openSettings(page) {
  if (typeof page !== 'string') page = '';
  if (W.settings && !W.settings.isDestroyed()) { W.settings.show(); W.settings.focus(); if (page) W.settings.webContents.send('settings:page', page); return; }
  W.settings = new BrowserWindow({
    width: 980, height: 700, minWidth: 820, minHeight: 560, frame: false, transparent: false,
    backgroundColor: '#101014', backgroundMaterial: 'acrylic', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 40 },
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: { preload }
  });
  logRenderer('settings', W.settings);
  W.settings.loadURL(pageURL('settings') + (page ? `?page=${page}` : ''));
  W.settings.on('closed', () => { W.settings = null; });
}

function rebuildDisplays() {
  const s = store.get();
  const displays = screen.getAllDisplays();
  const ids = new Set(displays.map(d => d.id));
  for (const [id, w] of W.edges) if (!ids.has(id) || !s.edge.enabled || !displayCfg(id).edge) { w.destroy(); W.edges.delete(id); }
  let removedWall = false;
  for (const [id, w] of W.walls) if (!ids.has(id) || !s.wallpaper.enabled || !displayCfg(id).wallpaper) { w.destroy(); W.walls.delete(id); removedWall = true; }
  if (removedWall) setTimeout(() => sendHelper({ cmd: 'restorewallpaper' }), 300);
  for (const d of displays) {
    const cfg = displayCfg(d.id);
    const e = W.edges.get(d.id);
    if (e && !e.isDestroyed()) {
      const b = d.bounds, cur = e.getBounds();
      if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width) { e.destroy(); W.edges.delete(d.id); } else if (cur.height !== b.height) e.setBounds(b);
    }
    if (s.edge.enabled && cfg.edge && !W.edges.has(d.id)) createEdge(d);
    if (s.wallpaper.enabled && cfg.wallpaper && !W.walls.has(d.id)) createWallpaper(d);
  }
  setTimeout(applyCaps, 1500);
  if (s.player.enabled) {
    if (!W.stage || W.stage.isDestroyed()) createStage();
    else { const b = stageDisplay().workArea; W.stage.setBounds(b); }
  } else if (W.stage && !W.stage.isDestroyed()) { W.stage.destroy(); W.stage = null; }
}

const hwndOf = (w) => w.getNativeWindowHandle().readBigUInt64LE(0).toString();
function pinDesktopLayer() {
  // Player first, then the light, so the light ends up lowest and the player sits just above it.
  if (W.stage && !W.stage.isDestroyed() && !W.stage.isFocused() && store.get().player.pin === 'desktop') sendHelper({ cmd: 'bottom', hwnd: hwndOf(W.stage) });
  for (const w of W.edges.values()) if (!w.isDestroyed() && w.isVisible()) sendHelper({ cmd: 'bottom', hwnd: hwndOf(w) });
}

// Lower the frame rate on any screen where an app (or a game) covers the desktop.
function applyCaps() {
  const fps = store.get().performance?.coveredFps ?? 30;
  const cov = state.covered || '';
  const rects = cov === 'all' ? null : cov.split(';').filter(Boolean).map(r => r.split(',').map(Number));
  for (const d of screen.getAllDisplays()) {
    const px = screen.dipToScreenRect(null, d.bounds);
    const covered = cov === 'all' || rects.some(([l, t]) => Math.abs(l - px.x) < 4 && Math.abs(t - px.y) < 4);
    const cap = covered && fps > 0 ? fps : 0;
    const wins = [W.edges.get(d.id), W.walls.get(d.id)];
    if (W.stage && !W.stage.isDestroyed() && stageDisplay().id === d.id) wins.push(W.stage);
    for (const w of wins) if (w && !w.isDestroyed() && w.__cap !== cap) { w.__cap = cap; w.webContents.send('cap', cap); }
  }
  if (DEV) console.log('[covered]', cov || 'none');
}

function applyEdgeVisibility() {
  const s = store.get();
  const hide = state.fullscreen && s.edge.stepAside;
  for (const w of W.edges.values()) {
    if (w.isDestroyed()) continue;
    if (hide && w.isVisible()) w.hide();
    else if (!hide && !w.isVisible()) w.showInactive();
  }
}

function envState() {
  const s = store.get();
  return { fullscreen: state.fullscreen, battery: state.battery, optimized: s.optimized || (state.battery && s.batterySaver) };
}

// ---------------------------------------------------------------- tray ("lives by the clock")
function buildTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png')));
  tray.setToolTip('Afterbeat');
  tray.on('click', () => openSettings());
  refreshTrayMenu();
}
function refreshTrayMenu() {
  if (!tray) return;
  const s = store.get();
  const toggle = (label, keyPath) => ({
    label, type: 'checkbox', checked: !!keyPath.split('.').reduce((o, k) => o[k], s),
    click: (item) => { store.setPath(keyPath, item.checked); onSettingsChanged(); }
  });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: state.media.title ? `${state.media.title} — ${state.media.artist}` : 'Nothing playing', enabled: false },
    { type: 'separator' },
    { label: 'Play / Pause', click: () => control({ cmd: 'playpause' }) },
    { label: 'Next', click: () => control({ cmd: 'next' }) },
    { label: 'Previous', click: () => control({ cmd: 'prev' }) },
    { type: 'separator' },
    toggle('Edge light', 'edge.enabled'),
    toggle('Desktop player', 'player.enabled'),
    toggle('Lyrics', 'lyrics.enabled'),
    toggle('Live wallpaper', 'wallpaper.enabled'),
    toggle('Optimized mode', 'optimized'),
    { type: 'separator' },
    { label: 'Settings…', click: openSettings },
    { label: 'Quit Afterbeat', click: () => { quitting = true; app.quit(); } }
  ]));
}
function updateTrayTooltip() {
  if (!tray) return;
  const m = state.media;
  tray.setToolTip(m.title ? `${m.title}\n${m.artist}` : 'Afterbeat');
  refreshTrayMenu();
}

// ---------------------------------------------------------------- control & settings
async function control(c) {
  if (spotify.isConnected()) {
    try { if (await spotify.control(c)) return; }
    catch (e) {
      if (DEV) console.log('[spotify] control failed, using Windows media keys:', e.message);
      if (e.status === 404) shell.openExternal('spotify:'); // no active device: wake the Spotify app
    }
  }
  const ours = state.media.sourceName === 'Afterbeat' || (state.localPlaying && !state.media.title);
  if (ours && W.engine && ['playpause', 'play', 'pause', 'next', 'prev', 'seek', 'shuffle'].includes(c.cmd)) {
    W.engine.webContents.send('local:control', c); return;
  }
  sendHelper(c);
}

function onSettingsChanged() {
  const s = store.get();
  spotify.setClientId((s.spotify?.clientId || '').trim());
  sendHelper({ cmd: 'source', id: s.source || 'spotify' });
  rebuildDisplays();
  applyEdgeVisibility();
  pinStage();
  app.setLoginItemSettings({ openAtLogin: !!s.launchAtLogin });
  broadcast('settings', s);
  broadcast('env', envState());
  for (const w of allWindows()) w.__cap = undefined;
  applyCaps();
  refreshTrayMenu();
}

// ---------------------------------------------------------------- IPC
function registerIpc() {
  ipcMain.handle('init', () => ({ settings: store.get(), media: state.media, queue: state.queue, recent: state.recent, liked: state.liked, spotify: spotify.status(), art: state.art ? { key: state.artKey, data: state.art } : null,
    lyrics: state.lyrics, albums: state.albums, video: state.video, palette: state.palette, env: envState(),
    displays: screen.getAllDisplays().map(d => ({ id: d.id, label: d.label, bounds: d.bounds, primary: d.id === screen.getPrimaryDisplay().id })) }));
  ipcMain.on('control', (_e, c) => control(c));
  ipcMain.on('source', (_e, id) => { store.setPath('source', id); sendHelper({ cmd: 'source', id }); });
  ipcMain.on('palette', (e, p) => { state.palette = p; broadcast('palette', p, BrowserWindow.fromWebContents(e.sender)); });
  let audioN = 0;
  ipcMain.on('audio', (_e, a) => {
    // Edge light gets every frame; the player and wallpaper only need ~20 updates a second.
    audioN++;
    for (const w of W.edges.values()) if (!w.isDestroyed() && w.isVisible()) w.webContents.send('audio', a);
    if (audioN % 3 === 0) for (const w of [W.stage, ...W.walls.values()]) if (w && !w.isDestroyed()) w.webContents.send('audio', a);
  });
  ipcMain.on('tray:image', (_e, dataUrl) => { if (tray) tray.setImage(nativeImage.createFromDataURL(dataUrl)); });
  ipcMain.on('stage:ignore', (_e, ignore) => { if (W.stage && !W.stage.isDestroyed()) W.stage.setIgnoreMouseEvents(ignore, { forward: true }); });
  ipcMain.on('stage:focus', () => { if (W.stage && !W.stage.isDestroyed()) W.stage.focus(); });
  ipcMain.handle('settings:set', (_e, patch) => { store.merge(patch); onSettingsChanged(); return store.get(); });
  ipcMain.handle('settings:reset', () => { store.reset(); onSettingsChanged(); return store.get(); });
  ipcMain.on('settings:open', (_e, page) => openSettings(page));
  ipcMain.on('app:quit', () => { quitting = true; app.quit(); });
  ipcMain.on('win:close', e => BrowserWindow.fromWebContents(e.sender)?.close());
  ipcMain.on('win:minimize', e => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.handle('wallpaper:base', () => {
    // The user's own wallpaper, so ours can melt back into it when the music stops.
    try {
      const f = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
      const buf = fs.readFileSync(f);
      const mime = buf[0] === 0x89 ? 'image/png' : 'image/jpeg';
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch { return null; }
  });
  ipcMain.handle('search', (_e, q) => spotify.isConnected() ? spotify.search(q) : services.search(q));
  ipcMain.handle('spotify:login', async (_e, opts) => { try { await spotify.login(opts || {}); return { ok: true, status: spotify.status() }; } catch (e) { return { ok: false, error: e.message }; } });
  ipcMain.handle('spotify:logout', () => { spotify.logout(); return spotify.status(); });
  ipcMain.handle('spotify:status', () => spotify.status());
  ipcMain.handle('spotify:playlists', () => spotify.isConnected() ? spotify.playlists().catch(() => []) : []);
  ipcMain.handle('play:item', async (_e, item) => {
    if (spotify.isConnected() && item.uri) { try { await spotify.playItem(item); return true; } catch (e) { if (e.status === 404) shell.openExternal(item.uri); else throw e; } return true; }
    if (item.uri) { shell.openExternal(item.uri); return true; }
    const url = services.serviceUrl('Spotify', item); if (url) shell.openExternal(url); return true;
  });
  ipcMain.handle('queue:skipTo', async (_e, n) => { if (!spotify.isConnected()) return false; await spotify.skipTo(n); return true; });
  ipcMain.handle('queue:add', async (_e, uri) => { if (!spotify.isConnected()) return false; await spotify.addToQueue(uri); return true; });
  ipcMain.handle('like:toggle', async () => {
    const m = state.media; if (!spotify.isConnected() || !m.uri) return null;
    const v = await spotify.setLiked(m.uri, !state.liked); state.liked = v; broadcast('liked', { uri: m.uri, liked: v }); return v;
  });
  ipcMain.handle('artist:albums', (_e, a) => (spotify.isConnected() && a?.id) ? spotify.artistAlbums(a.id) : services.artistAlbums(typeof a === 'string' ? a : a?.name));
  ipcMain.on('open:service', (_e, item) => {
    const url = item.uri || services.serviceUrl('Spotify', item);
    if (url) shell.openExternal(url);
  });
  ipcMain.handle('lyrics:offset', (_e, ms) => { store.setPath('lyrics.offset', ms); broadcast('settings', store.get()); return ms; });
  ipcMain.handle('pick:folder', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('library:scan', async (_e, folder) => {
    const tracks = await library.scan(folder);
    const s = store.get();
    if (!s.library.folders.includes(folder)) store.setPath('library.folders', [...s.library.folders, folder]);
    return tracks;
  });
  ipcMain.handle('library:all', () => library.scanAll(store.get().library.folders));
  ipcMain.handle('library:cover', (_e, file) => library.cover(file));
  ipcMain.on('library:play', (_e, payload) => { W.engine?.webContents.send('local:play', payload); });
  ipcMain.on('local:state', (_e, st) => {
    state.localPlaying = !!(st && st.active);
    broadcast('local', st);
  });
}

// ---------------------------------------------------------------- app lifecycle
app.whenReady().then(async () => {
  store.load(app.getPath('userData'));

  // Serve the app (fonts, renderer) and local media through a privileged, origin-bearing scheme.
  protocol.handle('afterbeat', (req) => {
    const u = new URL(req.url);
    if (u.host === 'media') {
      const file = decodeURIComponent(u.pathname.slice(1));
      return net.fetch(pathToFileURL(file).toString(), { headers: req.headers });
    }
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // System-audio loopback: the engine asks for display media; we answer with the primary screen + loopback audio.
  // No microphone, nothing recorded. The video track is stopped immediately by the engine.
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then(sources => cb({ video: sources[0], audio: 'loopback' }))
      .catch(() => cb({}));
  }, { useSystemPicker: false });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(['media', 'display-capture', 'fullscreen'].includes(perm)));

  registerIpc();
  spotify.init({ userData: app.getPath('userData'), id: (store.get().spotify?.clientId || '').trim(), emit: onSpotify });
  createEngine();
  startHelper();
  rebuildDisplays();
  buildTray();

  // Keep the edge light and the player on the desktop layer: every app window goes over them.
  setInterval(pinDesktopLayer, 2000);

  screen.on('display-added', rebuildDisplays);
  screen.on('display-removed', rebuildDisplays);
  screen.on('display-metrics-changed', () => setTimeout(rebuildDisplays, 300));
  const pw = () => { state.battery = powerMonitor.isOnBatteryPower(); broadcast('env', envState()); };
  powerMonitor.on('on-battery', pw); powerMonitor.on('on-ac', pw); pw();
  powerMonitor.on('resume', () => setTimeout(() => { for (const w of W.walls.values()) w.destroy(); W.walls.clear(); rebuildDisplays(); }, 1500));

  if (store.get().firstRun) { openSettings(); store.setPath('firstRun', false); }

  // Dev: CPU per window every 15 s, to keep an eye on smoothness.
  if (DEV) setInterval(() => {
    const names = new Map();
    for (const [n, w] of [['engine', W.engine], ['stage', W.stage], ['settings', W.settings], ...[...W.edges.values()].map(w => ['edge', w]), ...[...W.walls.values()].map(w => ['wall', w])])
      if (w && !w.isDestroyed()) names.set(w.webContents.getOSProcessId(), n);
    const m = app.getAppMetrics().map(p => `${names.get(p.pid) || p.type}:${p.cpu.percentCPUUsage.toFixed(1)}%`);
    console.log('[perf]', m.join(' '));
  }, 15000);

  // Dev: restart automatically when main-process files change.
  if (DEV) {
    let t = null;
    const mt = new Map();
    const changed = (full) => { try { const m = fs.statSync(full).mtimeMs; if (mt.get(full) === m) return false; const had = mt.has(full); mt.set(full, m); return had; } catch { return false; } };
    const prime = (dir) => { for (const f of fs.readdirSync(dir, { recursive: true })) changed(path.join(dir, String(f))); };
    prime(__dirname); prime(path.join(ROOT, 'src', 'renderer'));
    fs.watch(__dirname, (_ev, f) => {
      if (!f || !/\.(js|ps1)$/.test(f) || !changed(path.join(__dirname, f))) return;
      clearTimeout(t);
      t = setTimeout(() => { console.log('[dev] ' + f + ' changed — relaunching'); quitting = true; sendHelper({ cmd: 'quit' }); if (process.env.AFTERBEAT_LOOP) app.exit(42); else { app.relaunch(); app.exit(0); } }, 600);
    });
    // Renderer files: reload the windows.
    fs.watch(path.join(ROOT, 'src', 'renderer'), { recursive: true }, (_ev, f) => {
      if (!f || !/\.(js|css|html)$/.test(f) || !changed(path.join(ROOT, 'src', 'renderer', f))) return;
      clearTimeout(t);
      t = setTimeout(() => { console.log('[dev] ' + f + ' changed — reloading windows'); for (const w of allWindows()) w.webContents.reloadIgnoringCache(); }, 400);
    });
  }
});

app.on('second-instance', () => openSettings());
app.on('window-all-closed', (e) => { /* stay in the tray */ });
app.on('before-quit', () => {
  quitting = true;
  for (const w of W.walls.values()) if (!w.isDestroyed()) w.destroy();
  sendHelper({ cmd: 'quit', restore: true });
});
