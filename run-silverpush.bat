@echo off
setlocal
cd /d "%~dp0"
call npm.cmd run run:silverpush
exit /b %ERRORLEVEL%
