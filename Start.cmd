@echo off
cd /d "%~dp0"
if exist "CareerForge.html" (
  start "" "%~dp0CareerForge.html"
) else (
  echo Build the page with python -m forge or run Refresh.cmd.
  pause
)
