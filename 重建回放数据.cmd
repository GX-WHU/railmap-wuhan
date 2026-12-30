@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
call tools\run_python.cmd tools\rebuild.py
set "RESULT=%ERRORLEVEL%"
if errorlevel 1 (
    echo Build failed. Check the report above.
) else (
    echo Done. Open or refresh index.html.
)
pause
exit /b %RESULT%
