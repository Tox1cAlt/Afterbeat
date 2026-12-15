@echo off
rem Builds a Windows installer (dist\Afterbeat Setup 1.0.0.exe) with electron-builder.
cd /d "%~dp0"
if not exist logs mkdir logs
echo Building the installer, this takes a few minutes...
call npm run dist > logs\build.log 2>&1
if exist "dist\Afterbeat Setup 1.0.0.exe" (echo Done: dist\Afterbeat Setup 1.0.0.exe) else (echo Build failed - see logs\build.log)
