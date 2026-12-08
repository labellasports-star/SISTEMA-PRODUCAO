@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0backend"
if not exist logs mkdir logs

set "PATH=C:\Users\label\AppData\Local\Programs\nodejs;C:\Program Files\nodejs;%PATH%"
set "NODE_BIN=node.exe"
if exist "C:\Users\label\AppData\Local\Programs\nodejs\node.exe" set "NODE_BIN=C:\Users\label\AppData\Local\Programs\nodejs\node.exe"
if not exist "!NODE_BIN!" if exist "C:\Program Files\nodejs\node.exe" set "NODE_BIN=C:\Program Files\nodejs\node.exe"

REM Detecta ambiente operacional ativo (nao for?a troca antes da virada)
if exist ".env.production" (
    set "NODE_ENV=production"
) else (
    set "NODE_ENV=development"
)

echo =============================================================================== >> logs\backup_drive.log
echo [%date% %time%] Iniciando backup completo criptografado + Google Drive (User=%USERDOMAIN%\%USERNAME%, Env=%NODE_ENV%) >> logs\backup_drive.log

if exist "dist\cli\backupDriveCli.js" (
    "!NODE_BIN!" dist\cli\backupDriveCli.js >> logs\backup_drive.log 2>&1
) else (
    "!NODE_BIN!" node_modules\tsx\dist\cli.mjs scripts\backup-and-sync-drive.ts >> logs\backup_drive.log 2>&1
)

set "RC=%ERRORLEVEL%"
echo [%date% %time%] Encerrado com codigo %RC% >> logs\backup_drive.log
exit /b %RC%
