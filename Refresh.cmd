@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --refresh --open-page
set "result=%errorlevel%"
if %result% GEQ 1 pause
exit /b %result%
