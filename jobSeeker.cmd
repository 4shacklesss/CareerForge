@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --offline --open-page
if errorlevel 1 (
    echo Offline build failed. Run Check.cmd for diagnostics.
    pause
    exit /b 2
)
exit /b 0
