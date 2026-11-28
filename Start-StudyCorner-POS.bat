@echo off
title Study Corner POS ^& Ledger Hub
cd /d "%~dp0"

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo Failed to install dependencies.
    pause
    exit /b 1
  )
)

if not exist "dist\web\index.html" (
  echo Building Study Corner POS web frontend...
  call npm run build
  if errorlevel 1 (
    echo Failed to build web frontend.
    pause
    exit /b 1
  )
)

echo Starting Study Corner POS ^& Ledger Hub Server on port 8787...
start "" "http://localhost:8787"
call npm start
pause
