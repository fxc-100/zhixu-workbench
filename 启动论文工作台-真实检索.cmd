@echo off
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0research-onboarding\open-workbench.ps1" -Console
set "WB_RESULT=%ERRORLEVEL%"
pause
exit /b %WB_RESULT%
