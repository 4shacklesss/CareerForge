@echo off
setlocal
cd /d "%~dp0"
call "%~dp0Python.cmd" -B -m forge.coach --open
if errorlevel 1 pause
