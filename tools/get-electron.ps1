# Fallback: download the Electron runtime that matches node_modules\electron, verify its SHA-256, unpack it.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pkgDir = Join-Path $root 'node_modules\electron'
$version = (Get-Content (Join-Path $pkgDir 'package.json') -Raw | ConvertFrom-Json).version
$name = "electron-v$version-win32-x64.zip"
$sums = Get-Content (Join-Path $pkgDir 'checksums.json') -Raw | ConvertFrom-Json
$zip = Join-Path $env:TEMP $name
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Write-Output "Downloading $name"
Invoke-WebRequest "https://github.com/electron/electron/releases/download/v$version/$name" -OutFile $zip
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($hash -ne $sums.$name) { throw "Checksum mismatch for $name" }
Expand-Archive $zip -DestinationPath (Join-Path $pkgDir 'dist') -Force
Set-Content -Path (Join-Path $pkgDir 'path.txt') -Value 'electron.exe' -NoNewline
Remove-Item $zip
Write-Output 'Electron runtime ready'
