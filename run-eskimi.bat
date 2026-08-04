@echo off
setlocal
cd /d "%~dp0"
call npm.cmd run run:eskimi
exit /b %ERRORLEVEL%
