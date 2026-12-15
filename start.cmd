@echo off
rem Afterbeat launcher: installs project dependencies on first run, then starts the app.
rem If Node.js isn't installed, a portable copy is downloaded into .\runtime (nothing system-wide).
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs
where node >nul 2>nul
if errorlevel 1 (
  if not exist runtime\node\node.exe (
    echo Downloading a portable Node.js into %~dp0runtime ...
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\get-node.ps1 > logs\node-download.log 2>&1
  )
  set "PATH=%~dp0runtime\node;%PATH%"
)
node -v > logs\env.txt 2>&1
call npm -v >> logs\env.txt 2>&1
if not exist node_modules\electron\dist\electron.exe (
  echo Installing dependencies, first run only...
  call npm install --no-audit --no-fund > logs\install.log 2>&1
)
rem Newer npm versions skip install scripts by default; fetch Electron's runtime explicitly if needed.
if not exist node_modules\electron\dist\electron.exe (
  echo Downloading the Electron runtime...
  node node_modules\electron\install.js >> logs\install.log 2>&1
)
if not exist node_modules\electron\dist\electron.exe (
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\get-electron.ps1 >> logs\install.log 2>&1
)
echo Starting Afterbeat...
set AFTERBEAT_LOOP=1
:run
call npx electron . %* --dev > logs\run.log 2>&1
rem Exit code 42 = restart requested after a code change (dev mode).
if %errorlevel%==42 goto run
