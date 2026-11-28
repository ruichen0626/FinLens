@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22.13 or newer: https://nodejs.org/
  pause
  exit /b 1
)
node launcher.mjs --web
if errorlevel 1 pause
