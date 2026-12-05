@echo off
rem Pont de photogrammetrie de DigiArt : recoit les photos de l'atelier Acquisition 3D et lance COLMAP.
rem Ajouter --sim pour un moteur simule (sans COLMAP).
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js introuvable : l'installer depuis https://nodejs.org puis relancer.
  pause
  exit /b 1
)
node "%~dp0pont.mjs" %*
if errorlevel 1 pause
