// Tiny JSON settings store (userData/settings.json)
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  firstRun: true,
  launchAtLogin: false,
  optimized: false,          // fewer particles, 30 fps
  batterySaver: true,        // switch to optimized automatically on battery
  source: 'spotify',         // 'spotify' (Spotify app only), 'auto' (anything), or a Windows media app id
  spotify: { clientId: '' }, // your Spotify developer app's Client ID (PKCE login, no secret)
  preferredService: 'Spotify',
  accent: 'album',           // 'album' or a hex colour
  edge: {
    enabled: true,
    thickness: 26,           // px, base glow width
    glow: 1.0,               // glow strength multiplier
    sensitivity: 1.0,        // audio gain
    sparks: true,            // drifting embers
    corners: 34,             // corner radius px
    style: 'flow',           // flow | pulse | solid | aurora
    stepAside: true,         // hide when a full-screen app is running
    idleFade: true,          // ease out and stop drawing when paused
    color: 'album',          // album | pastel | mono | warm | moon
    react: 1.0,              // how hard the beat pushes the light (0 = calm)
    flicker: 1.0,            // flame-like shimmer (0 = steady)
    speed: 1.0,              // colour flow speed
    softness: 1.0,           // width of the glow
    embers: 1.0,             // spark amount
    saturation: 1.3,
    breathe: false,          // slow breathing glow
    eq: 'off',               // off | bottom | mirror
    eqBars: 48,
    eqHeight: 90
  },
  performance: { coveredFps: 30 },  // when an app covers a screen: 30 | 15 | 0 (pause) | -1 (full speed)
  player: {
    enabled: true,
    pin: 'desktop',          // desktop | top
    style: 'albums',         // albums | dial | pearl
    display: null,
    scale: 1.0,
    clock: true,
    showPlaylist: true,
    showCoverflow: true,
    parallax: true,          // panels float with the cursor
    parallaxAmount: 1.0,
    layout: {}               // saved positions of panels {id:{x,y}}
  },
  lyrics: {
    enabled: true,
    style: 'rise',           // rise | karaoke | stack
    font: 'Fraunces',
    size: 56,
    position: 'center',      // center | lower | upper
    tint: 'album',
    offset: 0                // ms
  },
  wallpaper: {
    enabled: true,
    mode: 'ambient',         // ambient (animated album art) | video-only
    dim: 0.35,
    blur: 0,
    youtube: false,
    youtubeKey: '',
    localFolder: ''
  },
  library: { folders: [] },
  displays: {}               // { [displayId]: { edge: bool, wallpaper: bool } }
};

let file = null;
let data = null;

function deepMerge(base, patch) {
  if (Array.isArray(patch) || typeof patch !== 'object' || patch === null) return patch;
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  for (const [k, v] of Object.entries(patch)) out[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? deepMerge(out[k], v) : v;
  return out;
}

function load(dir) {
  file = path.join(dir, 'settings.json');
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  data = deepMerge(DEFAULTS, saved);
  if (!data.v2) { data.source = 'spotify'; data.v2 = true; save(); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch (e) { console.error(e); } }, 200);
}
function get() { return data; }
function merge(patch) { data = deepMerge(data, patch); save(); }
function setPath(keyPath, value) {
  const keys = keyPath.split('.');
  let o = data;
  for (const k of keys.slice(0, -1)) { if (typeof o[k] !== 'object' || o[k] === null) o[k] = {}; o = o[k]; }
  o[keys[keys.length - 1]] = value;
  save();
}
function reset() { data = deepMerge(DEFAULTS, { firstRun: false }); save(); }

module.exports = { load, get, merge, setPath, reset, DEFAULTS };
