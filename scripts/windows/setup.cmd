@echo off
rem Double-click to set up Global Reader on Windows. Extra arguments pass
rem through to setup.ps1, e.g. "setup.cmd -ResetPassphrase".
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
echo.
pause
