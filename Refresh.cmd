@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -m forge --refresh
if errorlevel 1 pause
if exist "CareerForge.html" start "" "%~dp0CareerForge.html"
