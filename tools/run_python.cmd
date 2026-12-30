@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0.." || exit /b 1
set "PYTHONUTF8=1"
set "PYTHONDONTWRITEBYTECODE=1"
set "interpreter="

set "candidate=.venv\Scripts\python.exe"
if exist "%candidate%" call :probe

for /f "delims=" %%P in ('%SystemRoot%\System32\where.exe $PATH:py.exe 2^>nul') do (
    set "candidate=%%P"
    if not defined interpreter call :probe -3
)
rem Skip the Windows Store shortcuts that open the installer.
for /f "delims=" %%P in ('%SystemRoot%\System32\where.exe $PATH:python.exe $PATH:python3.exe 2^>nul') do (
    set "candidate=%%P"
    if not defined interpreter if /i not "%%~dpP"=="%LOCALAPPDATA%\Microsoft\WindowsApps\" call :probe
)

rem Optional fallback for a portable installation outside PATH.
if not defined interpreter if exist ".railmap-local\python.txt" (
    for /f "usebackq delims=" %%P in (".railmap-local\python.txt") do (
        set "candidate=%%~fP"
        if not defined interpreter if /i "%%~xP"==".exe" call :probe
    )
)
if not defined interpreter (
    echo 未找到 Python 3.10 或更新版本。请将 Python 添加到 PATH，或在项目目录中创建 .venv。 1>&2
    exit /b 1
)
"%interpreter%" %option% -B %*
exit /b %errorlevel%

:probe
"%candidate%" %1 -B -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if errorlevel 1 exit /b 1
set "interpreter=%candidate%"
set "option=%1"
exit /b 0
