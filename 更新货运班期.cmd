@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
call tools\run_python.cmd tools\update_freight.py
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" echo 未完成班期更新，请查看上方提示。
timeout /t 10 >nul 2>&1
exit /b %RESULT%
