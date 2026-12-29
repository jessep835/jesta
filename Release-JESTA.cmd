@echo off
rem Double-click to publish a new version of JESTA.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\release.ps1" %*
echo.
pause
