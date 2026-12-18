@echo off
rem Starts Ledgerline on this laptop in server mode. Keep this window open - closing it stops Ledgerline.
cd /d "%~dp0"
findstr /b /c:"'use strict';" server.js >nul 2>nul || (echo. & echo server.js has been changed - it should start with 'use strict';. Take a fresh server.js from the ledgerline-cloud zip. & echo Your settings belong in server.env. Tip: in File Explorer turn on View - Show - File name extensions. & pause & exit /b 1)
if not exist server.env (echo First double-click setup.bat - it creates server.env for you. & pause & exit /b 1)
findstr /c:"CHANGE-ME" server.env >nul && (echo server.env still has CHANGE-ME placeholders. Double-click setup.bat first - it fills them in. & pause & exit /b 1)
if not exist node_modules\pg (call npm install --omit=dev)
node tools\start.js
if errorlevel 1 (echo. & echo Ledgerline stopped. If the message mentions a role, a password or the database, double-click setup.bat and choose again.)
pause
