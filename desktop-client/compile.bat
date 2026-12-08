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
copy /y "PCP-Industrial-Labella.exe" "..\dist-installer\PCP-Industrial-Labella.exe"
copy /y "..\dist-installer\Instalador-PCP-Labella-Sports.exe" "..\backend\public\Instalador-PCP-Labella-Sports.exe"
copy /y "app.ico" "..\dist-installer\app.ico"
copy /y "app.ico" "..\backend\public\app.ico"
copy /y "app.ico" "..\frontend\public\app.ico"
copy /y "..\frontend\public\favicon-v5.ico" "..\backend\public\favicon-v5.ico"
copy /y "..\frontend\public\favicon-v5.ico" "..\backend\public\favicon-v4.ico"
copy /y "..\frontend\public\favicon-v5.ico" "..\backend\public\favicon-v3.ico"
copy /y "..\frontend\public\favicon-v5.ico" "..\backend\public\favicon-v2.ico"
copy /y "..\frontend\public\favicon-v5.ico" "..\backend\public\favicon.ico"
copy /y "..\frontend\public\favicon-16x16-v5.png" "..\backend\public\favicon-16x16-v5.png"
copy /y "..\frontend\public\favicon-24x24-v5.png" "..\backend\public\favicon-24x24-v5.png"
copy /y "..\frontend\public\favicon-30x30-v5.png" "..\backend\public\favicon-30x30-v5.png"
copy /y "..\frontend\public\favicon-32x32-v5.png" "..\backend\public\favicon-32x32-v5.png"
copy /y "..\frontend\public\favicon-36x36-v5.png" "..\backend\public\favicon-36x36-v5.png"
copy /y "..\frontend\public\favicon-48x48-v5.png" "..\backend\public\favicon-48x48-v5.png"
copy /y "logo-pcp.png" "..\backend\public\logo-pcp.png"
copy /y "logo-pcp.png" "..\backend\public\logo-pcp-v2.png"
if exist "..\frontend\dist" (
    copy /y "app.ico" "..\frontend\dist\app.ico"
    copy /y "..\frontend\public\favicon-v5.ico" "..\frontend\dist\favicon-v5.ico"
    copy /y "..\frontend\public\favicon-v5.ico" "..\frontend\dist\favicon-v4.ico"
    copy /y "..\frontend\public\favicon-v5.ico" "..\frontend\dist\favicon-v3.ico"
    copy /y "..\frontend\public\favicon-v5.ico" "..\frontend\dist\favicon-v2.ico"
    copy /y "..\frontend\public\favicon-v5.ico" "..\frontend\dist\favicon.ico"
    copy /y "..\frontend\public\favicon-16x16-v5.png" "..\frontend\dist\favicon-16x16-v5.png"
    copy /y "..\frontend\public\favicon-24x24-v5.png" "..\frontend\dist\favicon-24x24-v5.png"
    copy /y "..\frontend\public\favicon-30x30-v5.png" "..\frontend\dist\favicon-30x30-v5.png"
    copy /y "..\frontend\public\favicon-32x32-v5.png" "..\frontend\dist\favicon-32x32-v5.png"
    copy /y "..\frontend\public\favicon-36x36-v5.png" "..\frontend\dist\favicon-36x36-v5.png"
    copy /y "..\frontend\public\favicon-48x48-v5.png" "..\frontend\dist\favicon-48x48-v5.png"
    copy /y "logo-pcp.png" "..\frontend\dist\logo-pcp.png"
    copy /y "logo-pcp.png" "..\frontend\dist\logo-pcp-v2.png"
)

echo Compilacao concluida com sucesso!
