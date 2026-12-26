@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --startup --open-page
if errorlevel 2 (
    echo Build interrupted. Run Check.cmd for local diagnostics.
    pause
    exit /b 2
)
call "%~dp0Python.cmd" -m forge --watch
set "result=%errorlevel%"
if %result% GEQ 1 pause
exit /b %result%
