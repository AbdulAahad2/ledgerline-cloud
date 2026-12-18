@echo off
rem First-time setup: fills in server.env and prepares the database. Safe to run again.
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22 from nodejs.org first, then run this again. & pause & exit /b 1)
if not exist node_modules\pg (call npm install --omit=dev)
node tools\setup.js
pause
