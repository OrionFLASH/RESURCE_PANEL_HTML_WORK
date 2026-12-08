@echo off
powershell.exe -NoProfile -File "%~dp0start-server.ps1" %*
exit /b %ERRORLEVEL%
