@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title SpeakMate Desktop

if not exist ".env" (
  echo ERROR: .env file not found.
  echo Copy .env.example to .env and add your DeepSeek API key.
  pause
  exit /b 1
)
if not exist "static\vue\index.html" (
  echo The Vue interface has not been built yet. Run start_windows.bat once first.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  echo The Python environment is missing. Run start_windows.bat once first.
  pause
  exit /b 1
)
call ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt -r requirements-desktop.txt
if errorlevel 1 (
  echo Installing dependencies failed. Check your network and try again.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" desktop.py
if errorlevel 1 pause
