@echo off
rem Builds Ledgerline.exe - ONLY for the desktop-app plan (customers run Ledgerline on their own computers).
rem Not needed when Ledgerline runs on your laptop or AWS and customers use the browser.
cd /d "%~dp0"
findstr /b /c:"'use strict';" server.js >nul 2>nul || (echo. & echo server.js has been changed - it should start with 'use strict';. Take a fresh server.js from the ledgerline-cloud zip. & echo Tip: in File Explorer turn on View - Show - File name extensions, so server.js and server.env look different. & pause & exit /b 1)
set /p LICENSE_SERVER=Your website address (e.g. https://ledgerline.onrender.com): 
set /p LICENSE_PUBLIC_KEY=Your LICENSE_PUBLIC_KEY - all 60 characters, starting MCowBQYDK2VwAyEA: 
call npm install
call node tools\build-exe.js
echo.
pause
