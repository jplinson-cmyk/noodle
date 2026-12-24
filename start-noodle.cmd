@echo off
rem Starts Noodle on this PC at http://localhost:8090. Close the three windows to stop it.
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Packages\PHP.PHP.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe;%PATH%"
set "PHPRC=%~dp0dev\noodle.ini"
php -r "exit(PHP_VERSION_ID < 80300 ? 1 : 0);" 2>nul || (
  echo Noodle needs PHP 8.3. Install it with this command, then start Noodle again:
  echo   winget install --id PHP.PHP.8.3
  pause
  exit /b 1
)
if not exist "%ProgramFiles%\PostgreSQL\16\bin\pg_ctl.exe" (
  echo Noodle needs PostgreSQL 16. Install it with this command, then start Noodle again:
  echo   winget install --id PostgreSQL.PostgreSQL.16 --interactive
  pause
  exit /b 1
)
rem A downloaded version comes with the file "new-version" and without the packages of other makers.
if not exist vendor\autoload.php echo.>new-version
if exist new-version (
  call composer install --no-dev --no-interaction || (
    echo The packages could not be downloaded. Check the internet connection, and that Composer is installed: https://getcomposer.org/download
    pause
    exit /b 1
  )
)
rem Makes the database in a new folder, or builds it again in a folder that was unpacked from a backup.
php dev\restore.php || (
  pause
  exit /b 1
)
rem Noodle's own PostgreSQL. It keeps running quietly until the PC shuts down.
rem Hidden and on its own, because closing a window would cut off a database that was started in it.
"%ProgramFiles%\PostgreSQL\16\bin\pg_ctl.exe" status -D storage\postgres >nul 2>&1 && goto ready
"%ProgramFiles%\PostgreSQL\16\bin\pg_isready.exe" -q -h 127.0.0.1 -p 5433
if not errorlevel 2 (
  echo Another copy of Noodle is still running. Restart the PC, then open only this one.
  pause
  exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "(Start-Process -PassThru -WindowStyle Hidden ($env:ProgramFiles + '\PostgreSQL\16\bin\pg_ctl.exe') 'start -w -D storage\postgres -l storage\logs\postgres.log').WaitForExit()"
:ready
if exist new-version (
  php artisan migrate --force || (
    pause
    exit /b 1
  )
  php artisan view:clear >nul
  del new-version
)
rem Already open: only show it. A second copy would do every scheduled job twice.
"%SystemRoot%\System32\curl.exe" -s -o nul --max-time 60 http://localhost:8090/up && (
  if /i not "%~1"=="web" start "" http://localhost:8090
  exit /b 0
)
rem The first PHP program writes this list. Three at once get in each other's way.
if not exist bootstrap\cache\services.php php artisan package:discover >nul
rem This one stops by itself after a change of plugins, so that it reads the new files. It starts again after two seconds.
set "WORK=for /l %%i in (0,0,1) do (php artisan queue:work --tries=3 & ping -n 3 127.0.0.1 >nul)"
rem With "web" everything runs in this one window.
if /i "%~1"=="web" (
  start "" /b cmd /c "%WORK%" >nul 2>&1
  start "" /b php artisan schedule:work >nul 2>&1
  goto web
)
start "Noodle emails and notices" /min cmd /c "%WORK%"
start "Noodle scheduled jobs" /min php artisan schedule:work
rem On the first start: the page where the administrator chooses a password.
set "PAGE=http://localhost:8090"
if exist storage\logs\first-link.log (
  set /p PAGE=<storage\logs\first-link.log
  del storage\logs\first-link.log
)
start "" "%PAGE%"
:web
rem --no-reload lets PHP see the Windows temp folder. Without it every file upload fails.
php artisan serve --host=localhost --port=8090 --no-reload
