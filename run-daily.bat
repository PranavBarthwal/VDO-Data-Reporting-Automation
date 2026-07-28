@echo off
setlocal
cd /d "%~dp0"
call npm.cmd run run:vdo
exit /b %ERRORLEVEL%
