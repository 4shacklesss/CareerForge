@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "Watch.txt" type nul > "Watch.txt"
notepad.exe "%~dp0Watch.txt"
