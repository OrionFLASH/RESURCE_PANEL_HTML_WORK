@echo off
node.exe "%~dp0server-control.cjs" start %*
exit /b %ERRORLEVEL%
