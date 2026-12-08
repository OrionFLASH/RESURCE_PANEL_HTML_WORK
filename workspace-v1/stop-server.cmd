@echo off
powershell.exe -NoProfile -File "%~dp0stop-server.ps1"
exit /b %ERRORLEVEL%
