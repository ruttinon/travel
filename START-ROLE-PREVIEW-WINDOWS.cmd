@echo off
setlocal
cd /d "%~dp0"
set "UNFOLD_DATA_DIR=%~dp0preview-data"
set "UNFOLD_PREVIEW_ROLES=1"
set "UNFOLD_SEED_CHIANG_MAI=1"
set "UNFOLD_STAGING=0"
set "TRAVAL_ENABLE_DEMO_AUTH=0"
if not defined PORT set "PORT=0"
if not exist "%UNFOLD_DATA_DIR%\osm-places.sqlite" (
    node scripts/osm/import_osm_places.js
    if errorlevel 1 (
        echo Preview data could not be prepared.
        pause
        exit /b 1
    )
)
call "%~dp0run.bat"
