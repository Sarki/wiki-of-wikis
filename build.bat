@echo off
REM Cross-wiki search index: wikis.js -> search-index.js. No network, no server. Runs build.js via cscript (no PowerShell).
cscript //nologo "%~dp0build.js" %*
exit /b %errorlevel%
