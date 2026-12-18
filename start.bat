@echo off
REM Startet umgebungsmodell-machbarkeitsstudie unter Windows (Doppelklick).
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py -3.12 start.py %*
) else (
  python start.py %*
)
if errorlevel 1 (
  echo.
  echo Start fehlgeschlagen. Ist Python 3.12 installiert? https://www.python.org/downloads/
  pause
)
