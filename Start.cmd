@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge
if exist "CareerForge.html" start "" "%~dp0CareerForge.html"
call "%~dp0Python.cmd" -m forge --watch
if errorlevel 1 pause
