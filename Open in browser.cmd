@echo off
rem Starts Pets Medic POS as a web app on this PC and opens it in Chrome (or the default browser).
rem The books are the same as the desktop app. Close this window (or press Ctrl+C) to stop.
cd /d "%~dp0"
title Pets Medic POS - web
node src\web\server.js --open
pause
