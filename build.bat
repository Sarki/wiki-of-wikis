@echo off
REM Cross-wiki search index: wikis.js -> data.js. No network, no server. Runs build.ps1.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1"
exit /b %errorlevel%