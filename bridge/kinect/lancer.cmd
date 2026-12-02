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
rem Scan autour d'un objet : Kinect Fusion, livre avec le Developer Toolkit 1.8 (facultatif).
set "TK=%KINECT_TOOLKIT_DIR%"
if not defined TK set "TK=%ProgramFiles%\Microsoft SDKs\Kinect\Developer Toolkit v1.8.0\"
set "FUS="
if exist "%TK%Assemblies\Microsoft.Kinect.Toolkit.Fusion.dll" (
  copy /y "%TK%Assemblies\Microsoft.Kinect.Toolkit.Fusion.dll" . >nul
  copy /y "%TK%Redist\amd64\KinectFusion180_64.dll" . >nul
  set "FUS=/define:FUSION /r:Microsoft.Kinect.Toolkit.Fusion.dll"
)
rem Mains fermees et poussees : Kinect Interaction, livre avec le meme Toolkit (facultatif).
set "INT="
if exist "%TK%Assemblies\Microsoft.Kinect.Toolkit.Interaction.dll" (
  copy /y "%TK%Assemblies\Microsoft.Kinect.Toolkit.Interaction.dll" . >nul
  copy /y "%TK%Redist\amd64\KinectInteraction180_64.dll" . >nul
  set "INT=/define:INTERACT /r:Microsoft.Kinect.Toolkit.Interaction.dll"
)
"%CSC%" /nologo /optimize+ /platform:x64 /codepage:65001 /r:"%KDLL%" /r:System.Web.Extensions.dll %FUS% %INT% /out:KinectBridge.exe KinectBridge.cs
if errorlevel 1 (
  pause
  exit /b 1
)
"%~dp0KinectBridge.exe" %*
if errorlevel 1 pause
