@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title SpeakMate English Coach

echo ==========================================
echo SpeakMate - English Speaking Coach
echo ==========================================

if not exist ".env" (
  echo ERROR: .env file not found.
  echo Copy .env.example to .env and add your DeepSeek API key.
  echo.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js 18 or later is required to build the Vue frontend.
  echo Install Node.js LTS from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)

if not exist "frontend\node_modules" (
  echo Installing Vue frontend dependencies...
  pushd frontend
  call npm install
  if errorlevel 1 (
    popd
    echo Vue dependency installation failed. Check your network and try again.
    pause
    exit /b 1
  )
  popd
)

echo Building the Vue interface so it always matches the current source code...
pushd frontend
call npm run build
if errorlevel 1 (
  popd
  echo Vue frontend build failed.
  pause
  exit /b 1
)
popd

if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment...
  where py >nul 2>nul
  if not errorlevel 1 (
    py -3 -m venv .venv
  ) else (
    python -m venv .venv
  )
  if errorlevel 1 (
    echo Could not create virtual environment. Check Python installation.
    pause
    exit /b 1
  )
)

".venv\Scripts\python.exe" -c "import flask, flask_limiter, requests, dotenv" >nul 2>nul
if errorlevel 1 (
  echo Installing missing dependencies...
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo Dependency installation failed. Check your network and try again.
    pause
    exit /b 1
  )
) else (
  echo Dependencies are already installed.
)

echo.
echo Starting SpeakMate. The Vue interface will open in your browser.
echo Keep this window open while using the website.
echo.
".venv\Scripts\python.exe" app.py
echo.
echo SpeakMate has stopped.
pause
