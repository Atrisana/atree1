@echo off
setlocal
cd /d "%~dp0"

title AF Intelligence - Local Server

echo ========================================================
echo   AF INTELLIGENCE - Financial Research Terminal
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js 22+ from https://nodejs.org/
    pause
    exit /b 1
)

if not exist ".env" (
    if exist ".env.example" (
        echo [INFO] .env not found. Creating from .env.example...
        copy /Y ".env.example" ".env" >nul
        echo [INFO] Edit .env to configure your keys before production use.
    )
)

if not exist "node_modules" (
    echo [INFO] Installing dependencies...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

echo [INFO] Starting AF Intelligence on http://localhost:3000 ...
echo [INFO] Press Ctrl+C to stop the server.
echo.

call npm run dev
if errorlevel 1 (
    echo.
    echo [ERROR] Server exited with an error.
    pause
    exit /b 1
)
