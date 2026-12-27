@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --explore --open-page
set "result=%errorlevel%"
if %result% GEQ 1 pause
exit /b %result%
