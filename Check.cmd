@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --doctor
set "result=%errorlevel%"
pause
exit /b %result%
