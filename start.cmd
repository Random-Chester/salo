@echo off
setlocal
set "NODE_DIR=%~dp0.tools\node-v22.11.0-win-x64"
if exist "%NODE_DIR%\node.exe" set "PATH=%NODE_DIR%;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required. Install it from https://nodejs.org or place a portable build in .tools\node-v22.11.0-win-x64
  pause
  exit /b 1
)
if not exist "%~dp0node_modules" call npm install --no-audit --no-fund
call npm run dev
