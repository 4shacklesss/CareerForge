@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if exist "%APPDATA%\uv\python\cpython-3.12-windows-x86_64-none\python.exe" (
  "%APPDATA%\uv\python\cpython-3.12-windows-x86_64-none\python.exe" -m forge --refresh
) else (
  where py.exe >nul 2>&1
  if errorlevel 1 (
    python -m forge --refresh
  ) else (
    py -3 -m forge --refresh
  )
)
if errorlevel 1 (
  echo Some updates failed. Check the source status in CareerForge.
  pause
)
if exist "CareerForge.html" start "" "%~dp0CareerForge.html"
