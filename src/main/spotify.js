// Spotify Web API connection (Authorization Code + PKCE, no client secret).
// Gives Afterbeat the real Spotify state: exact position, 640px artwork, the queue, recently played,
// playlists, likes, search that plays in Spotify, and playback control.
'use strict';
const { net, shell, safeStorage, app, BrowserWindow } = require('electron');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = 8898;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const SCOPES = [
  'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
  'user-read-recently-played', 'user-library-read', 'user-library-modify',
  'playlist-read-private', 'playlist-read-collaborative'
].join(' ');

let clientId = '';
let tok = null;            // { access_token, refresh_token, expires_at }
let tokFile = null;
let onState = () => {};    // (event, data) => void
let pollTimer = null;
let last = null;           // last /me/player response
let lastTrackId = null;
let backoffUntil = 0;
let lastQueueAt = 0;
const log = (...a) => { if (process.argv.includes('--dev')) console.log('[spotify]', ...a); };

// ---------------------------------------------------------------- token storage (encrypted with Windows DPAPI)
function loadTokens() {
  try {
    const buf = fs.readFileSync(tokFile);
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    tok = JSON.parse(json);
  } catch { tok = null; }
}
function saveTokens() {
  try {
    const json = JSON.stringify(tok);
    fs.writeFileSync(tokFile, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : json);
  } catch (e) { log('save failed', e.message); }
}

// ---------------------------------------------------------------- OAuth (PKCE)
const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let loginServer = null;

let loginWin = null;
/** In-app sign-in window: Spotify's own login page; we catch the redirect ourselves (no local server, no other browser). */
function login({ external = false } = {}) {
  if (!clientId) return Promise.reject(new Error('Add your Spotify Client ID first'));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const stateStr = b64url(crypto.randomBytes(12));
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge, state: stateStr });
  const url = `https://accounts.spotify.com/authorize?${q}`;
  log('authorize url', url);

  return new Promise((resolve, reject) => {
    let done = false;
    const finish = async (cbUrl) => {
      if (done) return; done = true;
      log('callback received', cbUrl.replace(/code=[^&]+/, 'code=…'));
      try { loginServer?.close(); } catch {}
      if (loginWin && !loginWin.isDestroyed()) loginWin.close();
      const u = new URL(cbUrl);
      if (u.searchParams.get('state') !== stateStr || u.searchParams.get('error')) { reject(new Error(u.searchParams.get('error') || 'state mismatch')); return; }
      try {
        await tokenRequest({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier });
        log('connected'); resolve(true); start();
      } catch (e) { log('token exchange failed', e.message); reject(e); }
    };

    // Local listener too, for the "use my browser" path.
    if (loginServer) { try { loginServer.close(); } catch {} }
    loginServer = http.createServer((req, res) => {
      const u = new URL(req.url, REDIRECT);
      if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><meta charset="utf-8"><body style="font:16px Segoe UI;background:#0c0c10;color:#fff;display:grid;place-items:center;height:100vh;margin:0"><h2>Afterbeat is connected to Spotify — you can close this tab.</h2>');
      finish(u.toString());
    });
    loginServer.on('error', () => {});
    loginServer.listen(PORT, '127.0.0.1');

    if (external) { shell.openExternal(url); return; }
    if (loginWin && !loginWin.isDestroyed()) loginWin.close();
    loginWin = new BrowserWindow({
      width: 480, height: 760, title: 'Connect Spotify — Afterbeat', autoHideMenuBar: true, backgroundColor: '#121212',
      webPreferences: { partition: 'persist:spotify-login', sandbox: true, contextIsolation: true }
    });
    const catchRedirect = (e, target) => { log('nav', String(target).slice(0, 90)); if (String(target).startsWith(REDIRECT)) { e.preventDefault(); finish(String(target)); } };
    loginWin.webContents.on('did-fail-load', (_e, code, desc, u) => { log('fail-load', code, desc, String(u).slice(0, 90)); if (String(u).startsWith(REDIRECT)) finish(String(u)); });
    loginWin.webContents.on('will-redirect', catchRedirect);
    loginWin.webContents.on('will-navigate', catchRedirect);
    loginWin.webContents.setWindowOpenHandler(({ url: u }) => { shell.openExternal(u); return { action: 'deny' }; });
    loginWin.on('closed', () => { loginWin = null; log('login window closed, done=', done); if (!done) { done = true; try { loginServer?.close(); } catch {} reject(new Error('Login window closed')); } });
    loginWin.loadURL(url);
  });
}

async function tokenRequest(form) {
  const res = await net.fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString()
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error_description || j.error || `token HTTP ${res.status}`);
  tok = { access_token: j.access_token, refresh_token: j.refresh_token || tok?.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  saveTokens();
  return tok;
}

async function accessToken() {
  if (!tok) throw new Error('not connected');
  if (Date.now() > tok.expires_at) await tokenRequest({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: clientId });
  return tok.access_token;
}

function logout() {
  tok = null; try { fs.unlinkSync(tokFile); } catch {}
  stop(); onState('status', status());
}

// ---------------------------------------------------------------- API
async function api(method, p, { query, body } = {}) {
  if (Date.now() < backoffUntil) throw Object.assign(new Error('rate limited'), { status: 429 });
  const url = 'https://api.spotify.com/v1' + p + (query ? '?' + new URLSearchParams(query) : '');
  const res = await net.fetch(url, {
    method, headers: { Authorization: 'Bearer ' + await accessToken(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 429) { backoffUntil = Date.now() + (+res.headers.get('retry-after') || 5) * 1000; throw Object.assign(new Error('rate limited'), { status: 429 }); }
  if (res.status === 401) { tok.expires_at = 0; }
  if (res.status === 204 || res.status === 202) return null;
  const text = await res.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw Object.assign(new Error(j?.error?.message || `HTTP ${res.status}`), { status: res.status, reason: j?.error?.reason });
  return j;
}

// ---------------------------------------------------------------- shaping
const img = (images, min = 300) => {
  if (!images?.length) return null;
  const s = images.slice().sort((a, b) => (a.width || 0) - (b.width || 0));
  return (s.find(i => (i.width || 640) >= min) || s[s.length - 1]).url;
};
const trackItem = (t) => t && ({
  kind: 'track', id: t.id, uri: t.uri, title: t.name, artist: (t.artists || []).map(a => a.name).join(', '),
  artistId: t.artists?.[0]?.id, album: t.album?.name, albumUri: t.album?.uri, art: img(t.album?.images, 64), artBig: img(t.album?.images, 600),
  duration: (t.duration_ms || 0) / 1000
});
const albumItem = (a) => a && ({ kind: 'album', id: a.id, uri: a.uri, title: a.name, artist: (a.artists || []).map(x => x.name).join(', '), art: img(a.images, 300), year: (a.release_date || '').slice(0, 4), type: a.album_type });

function mediaFrom(p) {
  const t = p?.item;
  if (!p || !t || p.currently_playing_type !== 'track') return null;
  const now = Date.now();
  return {
    key: 'spotify|' + t.id, source: 'Spotify', sourceName: 'Spotify', via: 'api',
    id: t.id, uri: t.uri, title: t.name, artist: t.artists.map(a => a.name).join(', '), artistId: t.artists[0]?.id,
    album: t.album?.name, albumUri: t.album?.uri, artUrl: img(t.album?.images, 600),
    status: p.is_playing ? 'Playing' : 'Paused', position: (p.progress_ms || 0) / 1000, duration: t.duration_ms / 1000,
    updated: now, now, shuffle: !!p.shuffle_state, repeat: p.repeat_state || 'off',
    volume: p.device?.volume_percent ?? null, device: p.device?.name || '', context: p.context?.uri || null, sessions: []
  };
}

// ---------------------------------------------------------------- polling
async function poll() {
  clearTimeout(pollTimer);
  let next = 4000;
  try {
    const p = await api('GET', '/me/player', { query: { additional_types: 'track' } });
    last = p;
    const m = mediaFrom(p);
    onState('media', m || { status: 'Stopped', title: '', via: 'api', source: 'Spotify', sourceName: 'Spotify', sessions: [] });
    if (m) {
      next = m.status === 'Playing' ? 1500 : 4000;
      if (m.id !== lastTrackId) {
        lastTrackId = m.id;
        refreshLists(true);
        liked(m.uri).then(v => onState('liked', { uri: m.uri, liked: v })).catch(() => {});
      } else if (Date.now() - lastQueueAt > 20000 && m.status === 'Playing') refreshLists(false);
    }
  } catch (e) {
    log('poll', e.message);
    next = e.status === 429 ? Math.max(5000, backoffUntil - Date.now()) : 6000;
    if (e.message === 'not connected') return;
  }
  pollTimer = setTimeout(poll, next);
}
async function refreshLists(withRecent) {
  lastQueueAt = Date.now();
  try {
    const q = await api('GET', '/me/player/queue');
    const seen = new Set();
    const items = (q?.queue || []).map(trackItem).filter(Boolean).filter(t => { if (seen.has(t.uri)) return false; seen.add(t.uri); return true; }).slice(0, 30);
    onState('queue', items);
  } catch (e) { log('queue', e.message); }
  if (withRecent) {
    try {
      const r = await api('GET', '/me/player/recently-played', { query: { limit: 30 } });
      const seen = new Set();
      onState('recent', (r?.items || []).map(i => trackItem(i.track)).filter(t => t && !seen.has(t.id) && seen.add(t.id)));
    } catch (e) { log('recent', e.message); }
  }
}
function kick(ms = 350) { clearTimeout(pollTimer); pollTimer = setTimeout(poll, ms); }
function start() { if (tok) { onState('status', status()); kick(50); } }
function stop() { clearTimeout(pollTimer); }

// ---------------------------------------------------------------- actions
async function control(c) {
  const playing = last?.is_playing;
  switch (c.cmd) {
    case 'playpause': await api('PUT', playing ? '/me/player/pause' : '/me/player/play'); break;
    case 'play': await api('PUT', '/me/player/play'); break;
    case 'pause': await api('PUT', '/me/player/pause'); break;
    case 'next': await api('POST', '/me/player/next'); break;
    case 'prev': await api('POST', '/me/player/previous'); break;
    case 'seek': await api('PUT', '/me/player/seek', { query: { position_ms: Math.round(c.pos * 1000) } }); break;
    case 'shuffle': await api('PUT', '/me/player/shuffle', { query: { state: String(!last?.shuffle_state) } }); break;
    case 'repeat': {
      const order = ['off', 'context', 'track'];
      await api('PUT', '/me/player/repeat', { query: { state: order[(order.indexOf(last?.repeat_state || 'off') + 1) % 3] } }); break;
    }
    case 'volume': await api('PUT', '/me/player/volume', { query: { volume_percent: Math.max(0, Math.min(100, Math.round(c.value))) } }); break;
    default: return false;
  }
  // optimistic local update so the UI reacts instantly
  if (last && (c.cmd === 'playpause' || c.cmd === 'play' || c.cmd === 'pause')) {
    last.is_playing = c.cmd === 'play' ? true : c.cmd === 'pause' ? false : !playing;
    const m = mediaFrom(last); if (m) onState('media', m);
  }
  kick(c.cmd === 'next' || c.cmd === 'prev' ? 450 : 300);
  return true;
}
async function playItem(item) {
  if (item.kind === 'track' && item.contextUri) await api('PUT', '/me/player/play', { body: { context_uri: item.contextUri, offset: { uri: item.uri } } });
  else if (item.kind === 'track') await api('PUT', '/me/player/play', { body: { uris: [item.uri] } });
  else await api('PUT', '/me/player/play', { body: { context_uri: item.uri } });
  kick(500);
}
async function skipTo(n) {
  // Jump ahead in the queue: Spotify has no "play queue item k", so skip k+1 times.
  for (let i = 0; i < n; i++) { await api('POST', '/me/player/next'); await new Promise(r => setTimeout(r, 140)); }
  kick(500);
}
async function addToQueue(uri) { await api('POST', '/me/player/queue', { query: { uri } }); setTimeout(() => refreshLists(false), 600); }
async function liked(uri) { const r = await api('GET', '/me/library/contains', { query: { uris: uri } }); return Array.isArray(r) ? !!r[0] : false; }
async function setLiked(uri, v) { await api(v ? 'PUT' : 'DELETE', '/me/library', { query: { uris: uri } }); return v; }

async function search(q) {
  const j = await api('GET', '/search', { query: { q, type: 'track,album,artist', limit: 10 } });
  return {
    songs: (j?.tracks?.items || []).map(trackItem),
    albums: (j?.albums?.items || []).map(albumItem),
    artists: (j?.artists?.items || []).map(a => ({ kind: 'artist', id: a.id, uri: a.uri, title: a.name, artist: a.name, art: img(a.images, 160) }))
  };
}
async function artistAlbums(artistId) {
  if (!artistId) return [];
  let j;
  try { j = await api('GET', `/artists/${artistId}/albums`, { query: { include_groups: 'album,single', limit: 10 } }); }
  catch (e) { log('artist albums failed', e.status, e.message); throw e; }
  const seen = new Set();
  return (j?.items || []).map(albumItem).filter(a => { const k = a.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
async function playlists() {
  const j = await api('GET', '/me/playlists', { query: { limit: 50 } });
  return (j?.items || []).filter(Boolean).map(p => ({ kind: 'playlist', id: p.id, uri: p.uri, title: p.name, artist: p.owner?.display_name || '', art: img(p.images, 64) }));
}
async function me() { return api('GET', '/me'); }

function status() { return { clientId: !!clientId, connected: !!tok, redirect: REDIRECT }; }

function init({ userData, id, emit }) {
  tokFile = path.join(userData, 'spotify-token.bin');
  clientId = id || '';
  onState = emit;
  loadTokens();
  if (tok && clientId) start();
}
function setClientId(id) {
  if (id === clientId) return;
  clientId = id || ''; tok = null; try { fs.unlinkSync(tokFile); } catch {}
  stop(); onState('status', status());
}

module.exports = { init, setClientId, login, logout, status, control, playItem, addToQueue, skipTo, liked, setLiked, search, artistAlbums, playlists, me, kick, isConnected: () => !!tok && !!clientId, REDIRECT };
