@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

title AF Intelligence - Build Windows EXE

echo ========================================================
echo   AF INTELLIGENCE - Windows EXE Builder (Node SEA)
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js 22+ from https://nodejs.org/
    pause
    exit /b 1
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

echo [1/5] Building frontend with Vite...
call npx vite build
if errorlevel 1 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)

if not exist "build" mkdir "build"
if not exist "dist-exe" mkdir "dist-exe"

echo [2/5] Bundling backend server with esbuild...
call npx esbuild server.ts --bundle --platform=node --format=cjs --outfile=build\server.cjs --external:vite --external:@tailwindcss/vite --external:@vitejs/plugin-react --log-level=warning
if errorlevel 1 (
    echo [ERROR] Backend bundle failed.
    pause
    exit /b 1
)

echo [3/5] Generating Node SEA configuration and blob...
> "build\sea-config.json" (
    echo {
    echo   "main": "build/server.cjs",
    echo   "output": "build/sea-prep.blob",
    echo   "disableExperimentalSEAWarning": true,
    echo   "useCodeCache": false
    echo }
)

call node --experimental-sea-config build\sea-config.json
if errorlevel 1 (
    echo [ERROR] Failed to generate SEA blob. Ensure Node.js 22+ is installed.
    pause
    exit /b 1
)

echo [4/5] Copying Node binary and injecting SEA blob...
for /f "delims=" %%i in ('node -e "console.log(process.execPath)"') do set "NODE_EXE=%%i"
copy /Y "%NODE_EXE%" "dist-exe\af-intelligence.exe" >nul
if errorlevel 1 (
    echo [ERROR] Failed to copy Node executable.
    pause
    exit /b 1
)

call npx --yes postject "dist-exe\af-intelligence.exe" NODE_SEA_BLOB "build\sea-prep.blob" --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
if errorlevel 1 (
    echo [ERROR] postject failed to inject SEA blob.
    pause
    exit /b 1
)

echo [5/5] Copying frontend assets and config templates...
if exist "dist-exe\dist" rmdir /s /q "dist-exe\dist"
xcopy /E /I /Y /Q "dist" "dist-exe\dist" >nul
if exist ".env.example" copy /Y ".env.example" "dist-exe\.env.example" >nul
if exist ".env" copy /Y ".env" "dist-exe\.env" >nul

echo.
echo ========================================================
echo   BUILD COMPLETE!
echo   Output: dist-exe\af-intelligence.exe
echo   Run it directly from the dist-exe\ folder.
echo ========================================================
pause
