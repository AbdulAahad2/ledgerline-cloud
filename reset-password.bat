@echo off
rem Forgotten a password? This gives one user a temporary password. It only works on the computer where Ledgerline runs.
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22 from nodejs.org first. & pause & exit /b 1)
node --disable-warning=ExperimentalWarning tools\reset-password.js
pause
