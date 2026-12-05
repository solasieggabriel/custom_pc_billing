@echo off
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if exist "%STARTUP%\PC-Timer.lnk" (
    del /f /q "%STARTUP%\PC-Timer.lnk"
    echo Removed PC Timer from Windows Startup.
) else (
    echo PC Timer Startup shortcut was not found.
)
pause

