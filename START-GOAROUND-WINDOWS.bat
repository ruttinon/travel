@echo off
setlocal
cd /d "%~dp0"
title GoAround - Local development

where node.exe >nul 2>nul
if errorlevel 1 goto :node_required
node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || (major === 22 && minor >= 14) ? 0 : 1)"
if errorlevel 1 goto :node_required

if not exist "node_modules\qrcode-generator\package.json" (
    call npm.cmd ci --ignore-scripts --no-fund --no-audit
    if errorlevel 1 goto :failed
)

node scripts\start-local.js
if errorlevel 1 goto :failed
exit /b 0

:node_required
echo Install Node.js 22.14 or newer from https://nodejs.org/ and run this file again.
goto :failed

:failed
echo GoAround could not start. See the message above.
pause
exit /b 1
