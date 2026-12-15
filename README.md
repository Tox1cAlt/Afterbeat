# Afterbeat

A Windows 11 desktop app that recreates the iBaila look and feel: a music-reactive edge light, a glass desktop player with an album cover flow, synced lyrics that rise word by word, and a live wallpaper that plays along with the song.

It is linked to Spotify: your real queue, likes, search and playback control, plus your own music folders.

## Install & run

**Requirements:** Windows 10 or 11 (x64). Node.js 20+ is optional — if it isn't installed, `start.cmd` downloads a portable copy into `runtime\` (nothing system-wide).

1. Double-click **`start.cmd`**. The first run installs the project's dependencies into `node_modules\` (a few minutes) and then starts Afterbeat. Logs go to `logs\`.
2. After that, double-click **`Afterbeat.vbs`** to start it without a console window.
3. Afterbeat lives by the clock (system tray). Left-click the tray icon for settings; right-click for quick toggles and Quit.

Optional:
- **Installer:** double-click `build-installer.cmd` → `dist\Afterbeat Setup 1.0.0.exe` (per-user install, Start-menu + desktop shortcuts).
- **Start with Windows:** Settings → General → Start with Windows.

## What's in it

| Feature | How it works |
|---|---|
| Edge light | One transparent, click-through window per display that sits behind your apps. A WebGL shader draws a glow along the screen edge (flame-like turbulence, white-hot rim), colours flow around the border from the album palette, kicks push it forward; embers drift in from the edge. It eases out and **stops drawing entirely** when playback pauses. Styles: Flow, Pulse, Aurora, Solid. Mood presets (Calm, Ambient, Vivid, Party), colour modes (album, pastel, mono, warm, moonlight), sliders for reactivity, flicker, speed, softness, saturation and embers, and a slow breathing mode. |
| Equalizer | Optional bars along the bottom edge (or mirrored) in the album's colours; bar count and height adjustable. |
| Music reactivity | Windows system-audio **loopback** (WASAPI via Chromium's `getDisplayMedia` loopback) — never the microphone, nothing recorded. The engine computes level/bass/mid/high bands with adaptive gain and detects beats with low-band spectral flux. |
| Now playing | A small PowerShell helper (`src/main/helper.ps1`, no install) reads Windows' **Global System Media Transport Controls** — the same source as the volume flyout — for title, artist, album, artwork, timeline and playback state, and sends play/pause/next/previous/seek back to the app. |
| Album colours | k-means palette extraction from the artwork, tuned for glow (saturation/lightness clamped), eased between songs. Every surface (clock, glass, light) tints with it. |
| Desktop player | Big condensed clock, Up Next panel, glass cover flow of your real Spotify queue (recent on the left, now playing in the centre, up next on the right), glass player bar, search. Styles: **Albums**, **Dial** (spinning record + progress ring + album orbit), **Pearl**. Drag any widget to move it. Everything floats with your cursor (parallax, adjustable or off). Sits on the desktop behind your windows. |
| Lyrics | Time-synced lyrics from **LRCLIB** (open database). Styles: Rise (word by word), Karaoke (sweep), Stack (scrolling). Font, size, position and timing offset are adjustable. |
| Live wallpaper | One window per display placed **behind the desktop icons** (WorkerW, incl. Windows 11 24H2 layout). Can play the music video when available (matched local MP4/WebM from a folder you choose, or the official YouTube embed if you add your own free YouTube Data API key) or moving, blurred album art that breathes with the bass. When the music stops it melts back into your own wallpaper. |
| Tray "afterglow" | The tray icon becomes the album cover with a ring that beats along. |
| Multi-monitor | Light and wallpaper per display, toggled individually; choose which display shows the player. |
| Performance | Optimized mode (half-res, 30 fps, fewer embers), automatic on battery. When a game or app covers a monitor, the effects on that monitor drop to 30 / 15 / 5 fps (your choice, or full speed). Hides during full-screen games and presentations. |
| Your own songs | Add or drop a folder on the playlist; Afterbeat plays it and the light, lyrics and wallpaper follow. |

## Spotify

Afterbeat follows **only the Spotify app** (Settings → Spotify → Follow can switch to "Any app").

Connected through Spotify's official Web API (PKCE sign-in, no secret stored, token encrypted with Windows DPAPI):
- **Up Next** = your real Spotify queue; also **Recently Played** and **Your Playlists** (click to play, ⊕ to add to queue)
- Play / pause / next / previous / seek / shuffle / repeat / volume control Spotify directly
- Heart = save to / remove from Liked Songs
- Search = Spotify catalogue; songs play or queue in Spotify; artists open their albums in the cover flow
- Cover flow = your queue; click a card to skip to it. Searching an artist shows their albums until you go back to your queue

Setup: developer.spotify.com → Create app → redirect URI `http://127.0.0.1:8898/callback` → paste the Client ID in Settings → Spotify → Connect, then sign in in the small window. Spotify requires the account to have Premium for developer apps and playback control.

Without connecting, Afterbeat still follows Spotify through Windows' media controls (song, artwork, play/pause).

## Project layout

```
src/main/        main process: windows, tray, IPC, settings store, services (LRCLIB/iTunes/YouTube), local library, helper.ps1
src/renderer/    engine (audio + palette + local player, hidden), edge (WebGL light), stage (desktop player + lyrics),
                 wallpaper, settings, shared (state, glass CSS, fonts)
assets/          icon + tray icon
tools/           portable Node / Electron runtime fallbacks used by start.cmd
```

`start.cmd` runs in dev mode: `logs\run.log` gets main/renderer/helper logs, renderer edits hot-reload, and main-process edits restart the app.

## Known limits

- Apple Music's animated artwork isn't available to third-party apps, so "moving artwork" is generated from the cover.
- Glass blur applies to what's inside Afterbeat's own windows (Windows doesn't let a transparent window blur other apps), so panels use a tinted frosted look.
