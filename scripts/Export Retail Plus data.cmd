@echo off
rem Double-click on the Retail Plus PC. Exports every Retail Plus table to a folder on the Desktop.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0export-retailplus.ps1" %*
echo.
pause
