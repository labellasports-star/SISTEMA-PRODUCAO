@echo off
set CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe
set NET_DIR=C:\Windows\Microsoft.NET\Framework64\v4.0.30319
cd /d "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\desktop-client"

echo Compilando Launcher PCP-Industrial-Labella.exe...
"%CSC%" /nologo /codepage:65001 /target:winexe /win32icon:app.ico /reference:"%NET_DIR%\System.Web.Extensions.dll" /resource:logo-pcp.png /out:PCP-Industrial-Labella.exe Launcher.cs
if %ERRORLEVEL% NEQ 0 (
    echo Erro ao compilar Launcher
    exit /b %ERRORLEVEL%
)

echo Compilando Instalador Instalador-PCP-Labella-Sports.exe...
"%CSC%" /nologo /codepage:65001 /target:winexe /win32icon:app.ico /reference:"%NET_DIR%\System.Web.Extensions.dll" /resource:PCP-Industrial-Labella.exe /resource:app.ico /resource:logo-pcp.png /out:"..\dist-installer\Instalador-PCP-Labella-Sports.exe" Installer.cs
if %ERRORLEVEL% NEQ 0 (
    echo Erro ao compilar Instalador
    exit /b %ERRORLEVEL%
)

echo Copiando artefatos atualizados...
copy /y "..\dist-installer\Instalador-PCP-Labella-Sports.exe" "..\backend\public\Instalador-PCP-Labella-Sports.exe"
copy /y "app.ico" "..\dist-installer\app.ico"
copy /y "app.ico" "..\backend\public\app.ico"
copy /y "app.ico" "..\backend\public\favicon.ico"
copy /y "app.ico" "..\frontend\public\favicon.ico"
copy /y "app.ico" "..\frontend\public\app.ico"
if exist "..\frontend\dist" (
    copy /y "app.ico" "..\frontend\dist\favicon.ico"
    copy /y "app.ico" "..\frontend\dist\app.ico"
    copy /y "logo-pcp.svg" "..\frontend\dist\logo-pcp.svg"
    copy /y "logo-pcp.png" "..\frontend\dist\logo-pcp.png"
)

echo Compilacao concluida com sucesso!
