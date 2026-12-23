@echo off
rem Pets Medic POS on a shop PC (owner, 2026-12-16): ONE double-click every morning.
rem  - starts Laravel (sign-in, users, roles) and the REAL books together, never the practice books
rem  - opens the browser at http://localhost:5180
rem  - works with no internet: everything runs on this PC; online sync sends the entries when the
rem    internet is back (Admin > Settings > This PC > Online sync)
rem Close this window to stop. The books are backed up and closed properly.
title Pets Medic POS
cd /d "%~dp0"

rem PHP 8.4 from WAMP when it is there (the PATH may point at an older PHP that Laravel refuses)
set "PHP="
for /d %%D in ("C:\wamp64\bin\php\php8.4*") do if exist "%%D\php.exe" set "PHP=%%D\php.exe"
if not defined PHP set "PHP=php"

where node >nul 2>nul || (
  echo Node.js is not installed on this PC. Install Node.js 22 from nodejs.org, then try again.
  pause
  exit /b 1
)

rem Laravel only: the practice books are not started (POS_PRACTICE=false)
set "POS_PRACTICE=false"
rem WAMP switches a PHP debugging tool on; it makes signing in and the MySQL copy much slower
set "XDEBUG_MODE=off"
start "Pets Medic - sign-in (keep open)" /min "%PHP%" artisan serve --no-interaction --host=127.0.0.1 --port=8000

rem WhatsApp autobot: looks every minute whether the set day has come, and sends what is waiting
start "Pets Medic - WhatsApp (keep open)" /min "%PHP%" artisan schedule:work

rem The real books, signed in through that Laravel
set "POS_LARAVEL_URL=http://127.0.0.1:8000"
rem Exit code 75 = a backup was put back (Settings > Backups > Restore): start the books again
set "PM_SUPERVISED=1"
set "PM_OPEN=--open"
:run
node src\web\server.js %PM_OPEN%
if %errorlevel%==75 (
  set "PM_OPEN="
  goto run
)

rem The books have stopped: stop the sign-in window too
taskkill /fi "WINDOWTITLE eq Pets Medic - sign-in (keep open)*" /t /f >nul 2>nul
taskkill /fi "WINDOWTITLE eq Pets Medic - WhatsApp (keep open)*" /t /f >nul 2>nul
pause
