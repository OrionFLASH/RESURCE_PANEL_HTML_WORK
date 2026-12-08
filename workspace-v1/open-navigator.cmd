@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NAV_URL="
for /f "tokens=1,2" %%A in ('node.exe "%~dp0server-control.cjs" start -Background -Reuse -RequireData') do (
    if "%%A"=="OPEN" set "NAV_URL=%%B"
)
if not defined NAV_URL (
    echo Navigator could not start. See the error above.
    pause
    exit /b 1
)
echo %NAV_URL%
echo(%NAV_URL%| "%SystemRoot%\System32\clip.exe" 2>nul
start "" "%NAV_URL%"
if errorlevel 1 (
    echo Open the address above in your browser. It was copied if clipboard access was available.
    pause
)
exit /b 0
