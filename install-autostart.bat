@echo off
echo Setting up PC Timer to start automatically on Windows login...
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "TARGET=%~dp0start-all.bat"

powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%STARTUP%\PC-Timer.lnk'); $s.TargetPath = '%TARGET%'; $s.WorkingDirectory = '%~dp0'; $s.WindowStyle = 7; $s.Save()"

echo.
echo Done! PC Timer will now start automatically every time Windows logs in.
echo (Optional: Run as Admin to also allow port 3000 in Windows Firewall.)
netsh advfirewall firewall add rule name="PC Timer Web" dir=in action=allow protocol=TCP localport=3000 >nul 2>&1
pause

