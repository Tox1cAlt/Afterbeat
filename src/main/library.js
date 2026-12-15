// Local music folders + local wallpaper videos
'use strict';
const fs = require('fs');
const path = require('path');

const AUDIO = new Set(['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.webm']);
const VIDEO = new Set(['.mp4', '.webm', '.mov', '.m4v']);
let mm = null;
async function meta() { if (!mm) mm = await import('music-metadata'); return mm; }

function walk(dir, exts, out = [], depth = 0) {
  if (depth > 6 || out.length > 5000) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out, depth + 1);
    else if (exts.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

const trackCache = new Map();
async function readTrack(file) {
  if (trackCache.has(file)) return trackCache.get(file);
  let t = { file, title: path.basename(file, path.extname(file)), artist: '', album: '', duration: 0, url: 'afterbeat://media/' + encodeURIComponent(file) };
  try {
    const { parseFile } = await meta();
    const m = await parseFile(file, { duration: false, skipCovers: true });
    t = { ...t, title: m.common.title || t.title, artist: m.common.artist || m.common.albumartist || '', album: m.common.album || '', duration: m.format.duration || 0, track: m.common.track?.no || 0 };
  } catch {}
  trackCache.set(file, t);
  return t;
}

async function scan(folder) {
  const files = walk(folder, AUDIO).slice(0, 3000);
  const tracks = [];
  for (const f of files) tracks.push(await readTrack(f));
  tracks.sort((a, b) => (a.artist + a.album).localeCompare(b.artist + b.album) || (a.track || 0) - (b.track || 0));
  return tracks;
}
async function scanAll(folders) {
  const all = [];
  for (const f of folders || []) all.push(...await scan(f));
  return all;
}
async function cover(file) {
  try {
    const { parseFile, selectCover } = await meta();
    const m = await parseFile(file);
    const pic = selectCover ? selectCover(m.common.picture) : m.common.picture?.[0];
    if (!pic) return null;
    return `data:${pic.format};base64,${Buffer.from(pic.data).toString('base64')}`;
  } catch { return null; }
}

const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function matchVideo(folder, artist, title) {
  const t = norm(title), a = norm(artist);
  if (!t) return null;
  const vids = walk(folder, VIDEO);
  let best = null, score = 0;
  for (const v of vids) {
    const n = norm(path.basename(v, path.extname(v)));
    let s = 0;
    if (n.includes(t)) s += 2;
    if (a && n.includes(a)) s += 1;
    if (s > score) { score = s; best = v; }
  }
  return score >= 2 ? best : null;
}

module.exports = { scan, scanAll, cover, matchVideo };
