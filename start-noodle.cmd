@echo off
rem Starts Noodle on this PC. Close this window to stop it. With "web" it opens no browser.
title Noodle
cd /d "%~dp0"
node -e "const [a, b] = process.versions.node.split('.'); process.exit(+a > 26 || (+a === 26 && +b >= 8) ? 0 : 1)" 2>nul || (
  echo Noodle needs Node.js 26, version 26.8 or newer. Install it with this command, then start Noodle again:
  echo   winget install --id OpenJS.NodeJS.LTS
  if /i not "%~1"=="web" pause
  exit /b 1
)
node --disable-warning=ExperimentalWarning server\modules\backups\start.ts %* || (
  if /i not "%~1"=="web" pause
  exit /b 1
)
