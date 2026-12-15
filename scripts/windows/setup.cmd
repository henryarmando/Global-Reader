@echo off
rem Double-click to set up Global Reader on Windows. Extra arguments pass
rem through to setup.ps1, e.g. "setup.cmd -ResetPassphrase".
rem PowerShell is found by its full path, since PATH may not include it.
setlocal
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" set "PS=%ProgramFiles%\PowerShell\7\pwsh.exe"
if not exist "%PS%" (
  for %%P in (pwsh.exe powershell.exe) do if not defined FOUND if not "%%~$PATH:P"=="" set "PS=%%~$PATH:P" & set FOUND=1
)
if not exist "%PS%" (
  echo Windows PowerShell was not found. Install PowerShell 7 from https://aka.ms/powershell and run setup again.
  goto end
)
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
:end
echo.
pause
