@echo off
node.exe "%~dp0server-control.cjs" stop
exit /b %ERRORLEVEL%
