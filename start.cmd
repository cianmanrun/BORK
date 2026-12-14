@echo off
setlocal
cd /d "%~dp0"
where python.exe >nul 2>nul
if errorlevel 1 goto pylauncher
python.exe "%~dp0server.py" --open %*
goto finish
:pylauncher
py -3 "%~dp0server.py" --open %*
:finish
if errorlevel 1 pause
