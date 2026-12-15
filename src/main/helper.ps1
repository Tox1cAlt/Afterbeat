# Afterbeat native helper (Windows PowerShell 5.1, no install needed)
# - Reads "now playing" from Windows' Global System Media Transport Controls (GSMTC):
#   Spotify, Apple Music, Chrome/Edge/Firefox tabs (YouTube Music, SoundCloud, Amazon Music), etc.
# - Sends playback commands back to the playing app.
# - Places windows behind desktop icons (live wallpaper) and at the bottom of the z-order (desktop widgets).
# - Reports when a full-screen app / presentation is running so the light can step aside.
# Protocol: one JSON object per line on stdin (commands) and stdout (events).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8

function Emit($obj) {
  try { [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5)); [Console]::Out.Flush() } catch {}
}

# ---------- Win32 interop ----------
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
[ComImport, Guid("B92B56A9-8B55-4E14-9A89-0199BBB6F93B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopWallpaper {
  void SetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string monitorID, [MarshalAs(UnmanagedType.LPWStr)] string wallpaper);
  [return: MarshalAs(UnmanagedType.LPWStr)] string GetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string monitorID);
  [return: MarshalAs(UnmanagedType.LPWStr)] string GetMonitorDevicePathAt(uint monitorIndex);
  uint GetMonitorDevicePathCount();
}
public static class AbNative {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr FindWindow(string cls, string name);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string name);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr SetParent(IntPtr child, IntPtr parent);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int idx);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int idx, int val);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  // Repaint the user's own wallpaper after our live wallpaper windows go away. Each monitor's own image is
  // re-applied through IDesktopWallpaper, so per-monitor wallpapers are preserved.
  public static void RestoreWallpaper() {
    try {
      var dw = (IDesktopWallpaper)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD")));
      uint n = dw.GetMonitorDevicePathCount();
      for (uint i = 0; i < n; i++) {
        string id = dw.GetMonitorDevicePathAt(i);
        string wp = dw.GetWallpaper(id);
        if (!String.IsNullOrEmpty(wp)) dw.SetWallpaper(id, wp);
      }
    } catch { }
  }
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

  // Monitors whose work area is (almost) fully covered by some normal app window: "l,t,r,b;l,t,r,b"
  public static string CoveredMonitors(int ownPid) {
    var covered = new System.Collections.Generic.HashSet<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;            // tool windows
      var sb = new StringBuilder(256); GetClassName(h, sb, 256); string c = sb.ToString();
      if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return true;
      uint pid; GetWindowThreadProcessId(h, out pid); if (ownPid > 0 && pid == (uint)ownPid) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
      if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref mi)) return true;
      var w = mi.rcWork;
      int ix = Math.Max(0, Math.Min(r.Right, w.Right) - Math.Max(r.Left, w.Left));
      int iy = Math.Max(0, Math.Min(r.Bottom, w.Bottom) - Math.Max(r.Top, w.Top));
      double area = (double)(w.Right - w.Left) * (w.Bottom - w.Top);
      if (area > 0 && ix * (double)iy / area >= 0.85) { var m = mi.rcMonitor; covered.Add(m.Left + "," + m.Top + "," + m.Right + "," + m.Bottom); }
      return true;
    }, IntPtr.Zero);
    return String.Join(";", covered);
  }

  // True when the foreground window (not the desktop, not us) covers its whole monitor: games, videos, slideshows.
  public static bool ForegroundIsFullscreen(int ownPid) {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return false;
    var sb = new StringBuilder(256); GetClassName(h, sb, 256);
    string c = sb.ToString();
    if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return false;
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (ownPid > 0 && pid == (uint)ownPid) return false;
    RECT r; if (!GetWindowRect(h, out r)) return false;
    var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref mi)) return false;
    return r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top && r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
  }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

  public static IntPtr FindWallpaperHost() {
    IntPtr progman = FindWindow("Progman", null);
    IntPtr res;
    // Ask Explorer to spawn the WorkerW that sits between the wallpaper and the icons.
    SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(0x1), 0, 1000, out res);
    SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 0, 1000, out res);
    IntPtr worker = IntPtr.Zero;
    // Classic layout (Win10 / Win11 before 24H2): top-level WorkerW right after the one holding SHELLDLL_DefView.
    EnumWindows((h, l) => {
      IntPtr shell = FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null);
      if (shell != IntPtr.Zero) worker = FindWindowEx(IntPtr.Zero, h, "WorkerW", null);
      return true;
    }, IntPtr.Zero);
    if (worker != IntPtr.Zero) return worker;
    // Windows 11 24H2+: the WorkerW is a child of Progman, below the icon view.
    worker = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
    if (worker != IntPtr.Zero) return worker;
    return progman;
  }
}
"@

# ---------- WinRT async helpers ----------
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$script:asTaskOp = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$type) {
  $t = $script:asTaskOp.MakeGenericMethod($type).Invoke($null, @($op))
  [void]$t.Wait(4000)
  if ($t.IsCompleted -and -not $t.IsFaulted) { return $t.Result }
  return $null
}

[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$MgrT   = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$PropsT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$StreamT = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]

$mgr = Await ($MgrT::RequestAsync()) $MgrT
if ($null -eq $mgr) { Emit @{ type = 'error'; msg = 'GSMTC unavailable' } }

$script:preferred = 'spotify'
$script:ownPid = 0
if ($env:AFTERBEAT_PID) { $script:ownPid = [int]$env:AFTERBEAT_PID }
$script:lastKey = ''
$script:lastSig = ''
$script:lastTimelineEmit = [DateTime]::MinValue
$script:lastFs = $null
$script:lastCov = $null
$script:lastFsCheck = [DateTime]::MinValue

function FriendlyName([string]$id) {
  $l = $id.ToLowerInvariant()
  if ($l -like '*spotify*') { return 'Spotify' }
  if ($l -like '*applemusic*' -or $l -like '*itunes*') { return 'Apple Music' }
  if ($l -like '*zunemusic*') { return 'Media Player' }
  if ($l -like '*chrome*') { return 'Chrome' }
  if ($l -like '*msedge*') { return 'Edge' }
  if ($l -like '*firefox*' -or $l -like '*308046b0af4a39cb*') { return 'Firefox' }
  if ($l -like '*brave*') { return 'Brave' }
  if ($l -like '*opera*') { return 'Opera' }
  if ($l -like '*amazon*') { return 'Amazon Music' }
  if ($l -like '*afterbeat*' -or $l -like '*electron*') { return 'Afterbeat' }
  return ($id -split '[\\!]')[-1] -replace '\.exe$', ''
}

function PickSession() {
  if ($null -eq $mgr) { return $null }
  $all = @($mgr.GetSessions())
  if ($script:preferred -eq 'spotify') {
    # Spotify only: ignore browsers, ads and every other app.
    foreach ($s in $all) { if ($s.SourceAppUserModelId -like '*spotify*') { return $s } }
    return $null
  }
  if ($script:preferred -ne 'auto') {
    foreach ($s in $all) { if ($s.SourceAppUserModelId -eq $script:preferred) { return $s } }
  }
  # Prefer whatever is actually playing, then Windows' own "current" session.
  foreach ($s in $all) { try { if ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { return $s } } catch {} }
  return $mgr.GetCurrentSession()
}

function ReadThumb($props) {
  if ($null -eq $props.Thumbnail) { return $null }
  try {
    $stream = Await ($props.Thumbnail.OpenReadAsync()) $StreamT
    if ($null -eq $stream) { return $null }
    $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms)
    $net.Dispose()
    $mime = $stream.ContentType; if (-not $mime) { $mime = 'image/png' }
    return "data:$mime;base64," + [Convert]::ToBase64String($ms.ToArray())
  } catch { return $null }
}

function Poll() {
  $s = PickSession
  $sessions = @()
  if ($null -ne $mgr) { foreach ($x in @($mgr.GetSessions())) { $sessions += @{ id = $x.SourceAppUserModelId; name = (FriendlyName $x.SourceAppUserModelId) } } }
  if ($null -eq $s) {
    $sig = 'none'
    if ($sig -ne $script:lastSig) { $script:lastSig = $sig; Emit @{ type = 'media'; status = 'Stopped'; title = ''; sessions = $sessions } }
    return
  }
  $props = Await ($s.TryGetMediaPropertiesAsync()) $PropsT
  $pb = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()
  $title = ''; $artist = ''; $album = ''
  if ($props) { $title = $props.Title; $artist = $props.Artist; $album = $props.AlbumTitle; if (-not $artist) { $artist = $props.AlbumArtist } }
  $status = "$($pb.PlaybackStatus)"
  $key = "$($s.SourceAppUserModelId)|$title|$artist"
  $pos = $tl.Position.TotalSeconds; $dur = ($tl.EndTime - $tl.StartTime).TotalSeconds
  $updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
  $sig = "$key|$status|$([int]$pos)|$([int]$dur)|$($sessions.Count)"
  $now = [DateTime]::UtcNow
  if ($key -ne $script:lastKey) {
    $script:lastKey = $key
    # Some apps publish the artwork a moment after the title; retry briefly.
    $art = ReadThumb $props
    if (-not $art) { Start-Sleep -Milliseconds 600; $props2 = Await ($s.TryGetMediaPropertiesAsync()) $PropsT; if ($props2) { $art = ReadThumb $props2 } }
    Emit @{ type = 'art'; key = $key; data = $art }
  }
  if ($sig -ne $script:lastSig -or ($status -eq 'Playing' -and ($now - $script:lastTimelineEmit).TotalMilliseconds -gt 1000)) {
    $script:lastSig = $sig; $script:lastTimelineEmit = $now
    Emit @{ type = 'media'; key = $key; source = $s.SourceAppUserModelId; sourceName = (FriendlyName $s.SourceAppUserModelId);
            title = $title; artist = $artist; album = $album; status = $status;
            position = $pos; duration = $dur; updated = $updated; now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();
            sessions = $sessions; preferred = $script:preferred }
  }
}

function CheckFullscreen() {
  $now = [DateTime]::UtcNow
  if (($now - $script:lastFsCheck).TotalMilliseconds -lt 1200) { return }
  $script:lastFsCheck = $now
  $st = 0; [void][AbNative]::SHQueryUserNotificationState([ref]$st)
  # 3 = D3D full-screen game, 4 = presentation mode. (2/"busy" also fires for our own overlay, so we check the
  # foreground window ourselves instead.)
  # Only step aside for exclusive full-screen games and presentations; stay over every normal app.
  $busy = ($st -eq 3 -or $st -eq 4)
  if ($busy -ne $script:lastFs) { $script:lastFs = $busy; Emit @{ type = 'fullscreen'; busy = $busy } }
  $cov = [AbNative]::CoveredMonitors($script:ownPid)
  if ($busy) { $cov = 'all' }
  if ($cov -ne $script:lastCov) { $script:lastCov = $cov; Emit @{ type = 'covered'; monitors = $cov } }
}

function Control($c) {
  $s = PickSession
  switch ($c.cmd) {
    'playpause' { if ($s) { [void](Await ($s.TryTogglePlayPauseAsync()) ([bool])) } }
    'play'      { if ($s) { [void](Await ($s.TryPlayAsync()) ([bool])) } }
    'pause'     { if ($s) { [void](Await ($s.TryPauseAsync()) ([bool])) } }
    'next'      { if ($s) { [void](Await ($s.TrySkipNextAsync()) ([bool])) } }
    'prev'      { if ($s) { [void](Await ($s.TrySkipPreviousAsync()) ([bool])) } }
    'shuffle'   { if ($s) { $cur = $s.GetPlaybackInfo().IsShuffleActive; [void](Await ($s.TryChangeShuffleActiveAsync(-not $cur)) ([bool])) } }
    'seek'      { if ($s) { [void](Await ($s.TryChangePlaybackPositionAsync([long]([double]$c.pos * 10000000))) ([bool])) } }
    'source'    { $script:preferred = "$($c.id)"; $script:lastSig = ''; $script:lastKey = '' }
    'refresh'   { $script:lastSig = ''; $script:lastKey = '' }
    'wallpaper' {
      $h = [IntPtr][long]$c.hwnd
      $wpHost = [AbNative]::FindWallpaperHost()
      [void][AbNative]::SetParent($h, $wpHost)
      $r = New-Object AbNative+RECT; [void][AbNative]::GetWindowRect($wpHost, [ref]$r)
      # SWP_NOACTIVATE | SWP_SHOWWINDOW
      [void][AbNative]::SetWindowPos($h, [IntPtr]::Zero, [int]$c.x - $r.Left, [int]$c.y - $r.Top, [int]$c.w, [int]$c.h, 0x0050)
      Emit @{ type = 'wallpaperAttached'; hwnd = "$($c.hwnd)"; host = "$wpHost" }
    }
    'bottom' {
      $h = [IntPtr][long]$c.hwnd
      # HWND_BOTTOM, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE
      [void][AbNative]::SetWindowPos($h, [IntPtr]1, 0, 0, 0, 0, 0x0013)
    }
    'restorewallpaper' { [AbNative]::RestoreWallpaper() }
    'quit' { if ($c.restore) { [AbNative]::RestoreWallpaper() }; exit 0 }
  }
}

Emit @{ type = 'ready' }
# Console.In.ReadLineAsync blocks on .NET Framework; a StreamReader over the raw stdin stream is truly async.
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
$pending = $reader.ReadLineAsync()
while ($true) {
  try {
    while ($pending.IsCompleted) {
      $line = $pending.Result
      if ($null -eq $line) { exit 0 }  # parent closed stdin
      if ($line.Trim()) { try { Control ($line | ConvertFrom-Json) } catch { Emit @{ type = 'error'; msg = "$_" } } }
      $pending = $reader.ReadLineAsync()
    }
    Poll
    CheckFullscreen
  } catch { Emit @{ type = 'error'; msg = "$_" } }
  Start-Sleep -Milliseconds 250
}
