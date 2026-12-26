@echo off
setlocal
set PYTHONUTF8=1
if exist "%APPDATA%\uv\python\cpython-3.12-windows-x86_64-none\python.exe" (
    "%APPDATA%\uv\python\cpython-3.12-windows-x86_64-none\python.exe" %*
) else (
    where py.exe >nul 2>&1
    if errorlevel 1 (
        python %*
    ) else (
        py -3 %*
    )
)
exit /b %errorlevel%
