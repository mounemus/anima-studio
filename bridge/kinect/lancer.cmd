@echo off
rem Pont Kinect de DigiArt : compile (1 seconde) puis lance. Ajouter --sim pour un capteur simule.
setlocal
cd /d "%~dp0"
tasklist /FI "IMAGENAME eq KinectBridge.exe" 2>nul | find /I "KinectBridge.exe" >nul
if not errorlevel 1 (
  echo Le pont Kinect tourne deja dans une autre fenetre : la fermer avant de le relancer.
  pause
  exit /b 1
)
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
set "KDLL="
for /d %%D in ("%WINDIR%\Microsoft.NET\assembly\GAC_MSIL\Microsoft.Kinect\v4.0_1.*") do set "KDLL=%%D\Microsoft.Kinect.dll"
if not defined KDLL (
  echo Runtime Kinect 1.x introuvable : installer le SDK Kinect for Windows 1.8 de Microsoft.
  pause
  exit /b 1
)
"%CSC%" /nologo /optimize+ /platform:x64 /codepage:65001 /r:"%KDLL%" /r:System.Web.Extensions.dll /out:KinectBridge.exe KinectBridge.cs
if errorlevel 1 (
  pause
  exit /b 1
)
"%~dp0KinectBridge.exe" %*
if errorlevel 1 pause
