@echo off
cd /d "%~dp0"
start "PC Timer Server" cmd /c "node server.js"
timeout /t 2 /nobreak >nul
start "" powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0client.ps1"

