@echo off
setlocal
cd /d "%~dp0"
if not defined UNFOLD_DATA_DIR set "UNFOLD_DATA_DIR=%~dp0data"
set "UNFOLD_SEED_CHIANG_MAI=1"
if not exist "%UNFOLD_DATA_DIR%\osm-places.sqlite" (
    node scripts/osm/import_osm_places.js
    if errorlevel 1 (
        echo Import failed. Check that Node.js is installed and stop the running app.
        pause
        exit /b 1
    )
)
call "%~dp0run.bat"
