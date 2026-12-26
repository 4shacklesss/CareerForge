@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge
if errorlevel 1 (
    echo Build interrupted. Run Check.cmd for local diagnostics.
    pause
    exit /b 2
)
if exist "CareerForge.html" start "" "%~dp0CareerForge.html"
call "%~dp0Python.cmd" -m forge --watch
if errorlevel 1 pause
