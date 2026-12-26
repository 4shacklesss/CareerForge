@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --repair-page
if errorlevel 1 (
    pause
    exit /b 2
)
start "" "%~dp0CareerForge.html"
