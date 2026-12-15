// Network services — all public, documented, no account scraping and no DRM circumvention.
//  * LRCLIB (lrclib.net): free, open synced-lyrics database (time-coded LRC).
//  * iTunes Search API: public catalog search + artwork (no key).
//  * YouTube Data API v3 (optional, your own key): finds an embeddable official video for the wallpaper.
'use strict';
const { net } = require('electron');

const UA = 'Afterbeat/1.0 (personal desktop visualizer)';
const cache = new Map();

async function getJSON(url, headers = {}) {
  if (cache.has(url)) return cache.get(url);
  const res = await net.fetch(url, { headers: { 'User-Agent': UA, ...headers } });
  if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; }
  const json = JSON.parse((await res.text()).trim());
  cache.set(url, json);
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return json;
}

// "Song (Official Video) [Remastered 2011] - Live" -> "Song"
function cleanTitle(t = '', artist = '') {
  // YouTube-style "Artist - Song" titles
  const a = cleanArtist(artist);
  if (a && t.toLowerCase().startsWith(a.toLowerCase() + ' - ')) t = t.slice(a.length + 3);
  else if (/^[^-]{2,40} - .+/.test(t) && !artist) t = t.replace(/^[^-]+ - /, '');
  return t.replace(/\s*[\(\[][^\)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|live|explicit|clean|hd|4k|mv)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s+-\s+(remaster(ed)?|live|radio edit|single version).*$/i, '')
    .replace(/\s*\(feat\.[^)]*\)|\s*\[feat\.[^\]]*\]|\s+feat\..*$/i, '')
    .trim();
}
const squash = (x) => (x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** YouTube often reports the channel ("BeeGeesVEVO") as artist and "Artist - Song (Official Video)" as title. */
function normalize(artist = '', title = '') {
  const m = /^(.{1,60}?)\s+[-–—]\s+(.+)$/.exec(title);
  if (m) {
    const ch = squash(artist.replace(/vevo$|\s*-\s*topic$|official$/i, ''));
    const pre = squash(m[1]);
    if (!artist || /vevo$|topic$|official$|records$|music$/i.test(artist) || (ch && (pre.includes(ch) || ch.includes(pre)))) {
      return { artist: m[1].trim(), title: m[2].trim() };
    }
  }
  return { artist: artist.replace(/VEVO$/i, '').replace(/\s*-\s*Topic$/i, '').trim(), title };
}
function cleanArtist(a = '') {
  return a.replace(/VEVO$/i, '').replace(/\s*-\s*Topic$/i, '').split(/,|&| x | feat\. | ft\. /i)[0].trim();
}

// ---------------------------------------------------------------- lyrics
function parseTime(s) {
  const m = /(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? (+m[1]) * 60 + parseFloat(m[2]) : 0;
}
function parseLRC(lrc) {
  const lines = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+:\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    let text = raw.replace(/\[(\d+:\d+(?:\.\d+)?)\]/g, '').trim();
    // Enhanced LRC word timing: <mm:ss.xx>word
    let words = null;
    if (/<\d+:\d+(?:\.\d+)?>/.test(text)) {
      words = [];
      const parts = text.split(/(<\d+:\d+(?:\.\d+)?>)/).filter(Boolean);
      let t = null;
      for (const p of parts) {
        const tm = /^<(\d+:\d+(?:\.\d+)?)>$/.exec(p);
        if (tm) t = parseTime(tm[1]);
        else if (p.trim()) words.push({ t, w: p.trim() });
      }
      text = words.map(w => w.w).join(' ');
    }
    for (const st of stamps) lines.push({ t: parseTime(st[1]), text, words });
  }
  lines.sort((a, b) => a.t - b.t);
  return lines;
}

async function fetchLyrics(m) {
  const n = normalize(m.artist, m.title);
  const artist = cleanArtist(n.artist), title = cleanTitle(n.title, n.artist);
  if (!artist || !title) return null;
  const q = new URLSearchParams({ artist_name: artist, track_name: title });
  if (m.album) q.set('album_name', m.album);
  if (m.duration > 0) q.set('duration', Math.round(m.duration));
  let rec = null;
  try { rec = await getJSON(`https://lrclib.net/api/get?${q}`); } catch (e) { if (e.status !== 404) throw e; }
  if (!rec || (!rec.syncedLyrics && !rec.plainLyrics)) {
    const list = await getJSON(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`);
    const scored = (list || []).filter(r => r.syncedLyrics || r.plainLyrics)
      .map(r => ({ r, s: (r.syncedLyrics ? 0 : 1000) + (m.duration ? Math.abs((r.duration || 0) - m.duration) : 0) }))
      .sort((a, b) => a.s - b.s);
    rec = scored[0]?.r || null;
  }
  if (!rec) return null;
  if (rec.instrumental) return { synced: false, instrumental: true, lines: [], source: 'LRCLIB' };
  if (rec.syncedLyrics) return { synced: true, lines: parseLRC(rec.syncedLyrics), source: 'LRCLIB' };
  return { synced: false, lines: rec.plainLyrics.split(/\r?\n/).filter(Boolean).map((text, i) => ({ t: i, text, words: null })), source: 'LRCLIB' };
}

// ---------------------------------------------------------------- catalog (iTunes Search API)
const big = (u) => u ? u.replace(/\/\d+x\d+bb\./, '/600x600bb.') : null;

async function search(q) {
  if (!q || !q.trim()) return { songs: [], albums: [], artists: [] };
  const [songs, albums, artists] = await Promise.all([
    getJSON(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: 'song', limit: 12 })}`),
    getJSON(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: 'album', limit: 10 })}`),
    getJSON(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: 'musicArtist', limit: 5 })}`)
  ]);
  return {
    songs: songs.results.map(r => ({ kind: 'song', title: r.trackName, artist: r.artistName, album: r.collectionName, art: big(r.artworkUrl100), url: r.trackViewUrl, duration: (r.trackTimeMillis || 0) / 1000 })),
    albums: albums.results.map(r => ({ kind: 'album', title: r.collectionName, artist: r.artistName, art: big(r.artworkUrl100), url: r.collectionViewUrl, year: (r.releaseDate || '').slice(0, 4) })),
    artists: artists.results.map(r => ({ kind: 'artist', title: r.artistName, artist: r.artistName, url: r.artistLinkUrl }))
  };
}

async function artistAlbums(name) {
  const artist = cleanArtist(name || '');
  if (!artist) return [];
  const j = await getJSON(`https://itunes.apple.com/search?${new URLSearchParams({ term: artist, entity: 'album', attribute: 'artistTerm', limit: 40 })}`);
  const seen = new Set();
  return j.results
    .filter(r => (r.artistName || '').toLowerCase().includes(artist.toLowerCase()))
    .filter(r => { const k = r.collectionName.toLowerCase().replace(/\s*[\(\[].*$/, ''); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''))
    .slice(0, 18)
    .map(r => ({ kind: 'album', title: r.collectionName, artist: r.artistName, art: big(r.artworkUrl100), url: r.collectionViewUrl, year: (r.releaseDate || '').slice(0, 4) }));
}

async function findArtwork(artist, title, album) {
  ({ artist, title } = normalize(artist, title));
  const term = `${cleanArtist(artist)} ${cleanTitle(title, artist)}`.trim();
  if (!term) return null;
  const j = await getJSON(`https://itunes.apple.com/search?${new URLSearchParams({ term, media: 'music', entity: 'song', limit: 5, country: 'US' })}`);
  if (process.argv.includes('--dev')) console.log('[art] itunes', JSON.stringify(term), j.resultCount);
  const hit = j.results.find(r => album && r.collectionName?.toLowerCase() === album.toLowerCase()) || j.results[0];
  return hit ? big(hit.artworkUrl100) : null;
}

// ---------------------------------------------------------------- YouTube (optional, user-supplied key)
async function youtubeVideo(key, artist, title) {
  ({ artist, title } = normalize(artist, title));
  const q = `${cleanArtist(artist)} ${cleanTitle(title, artist)} official video`;
  const j = await getJSON(`https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '3', q, key })}`);
  return j.items?.[0]?.id?.videoId || null;
}

// ---------------------------------------------------------------- open a pick where the user listens
function serviceUrl(service, item) {
  const q = [item.title, item.kind !== 'artist' ? item.artist : ''].filter(Boolean).join(' ');
  const enc = encodeURIComponent(q);
  const s = (service || '').toLowerCase();
  if (s.includes('spotify')) return `spotify:search:${enc}`;
  if (s.includes('apple')) return item.url || `https://music.apple.com/search?term=${enc}`;
  if (s.includes('soundcloud')) return `https://soundcloud.com/search?q=${enc}`;
  if (s.includes('amazon')) return `https://music.amazon.com/search/${enc}`;
  return `https://music.youtube.com/search?q=${enc}`;
}

module.exports = { normalize, fetchLyrics, search, artistAlbums, findArtwork, youtubeVideo, serviceUrl, parseLRC, cleanTitle, cleanArtist };
