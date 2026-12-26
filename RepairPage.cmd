@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --repair-page --open-page
if errorlevel 1 (
    pause
    exit /b 2
)
