@echo off
rem Creates licence signing keys - ONLY needed for the desktop-app (.exe) plan.
rem Not needed when Ledgerline runs on your laptop or AWS (server mode): customers' licence keys are made in your owner console.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install Node.js 22 from nodejs.org, then run this again. & pause & exit /b 1)
node tools\make-keys.js
echo.
echo Keep the PRIVATE key secret. Close this window when you have copied what you need.
pause
