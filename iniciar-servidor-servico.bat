@echo off
setlocal enabledelayedexpansion

REM Define o diretorio base do backend
cd /d "%~dp0backend"

if not exist logs mkdir logs

echo =============================================================================== >> logs\server_boot.log
echo [%date% %time%] [BOOT-SERVICE] Inicializando Servidor Central PCP Industrial... >> logs\server_boot.log
echo =============================================================================== >> logs\server_boot.log

REM Adiciona caminho padrao do Node.js ao PATH do servico SYSTEM
set "PATH=C:\Program Files\nodejs;C:\Users\label\AppData\Local\Programs\nodejs;%PATH%"

REM Se existir .env.production dedicado usa production; caso contrario usa a base operacional atual
if exist ".env.production" (
    set "NODE_ENV=production"
) else (
    set "NODE_ENV=development"
)

if "%PORT%"=="" set "PORT=4000"
if "%HOST%"=="" set "HOST=0.0.0.0"

echo [%date% %time%] Diretorio: %CD% >> logs\server_boot.log
echo [%date% %time%] Porta: %PORT% - Host: %HOST% - Ambiente: %NODE_ENV% >> logs\server_boot.log

REM Garante que o build compilado JavaScript em dist/server.js existe para execucao direta via Node.js
REM (evita o modulo tsx temporario que aciona uv_os_get_passwd e gera ENOMEM no Windows)
if not exist "dist\server.js" (
    echo [%date% %time%] Compilando TypeScript em dist/server.js... >> logs\server_boot.log
    call npm.cmd run build >> logs\server_boot.log 2>> logs\server_boot_error.log
)

:RESTART_LOOP
if exist "dist\server.js" goto RUN_NODE_DIST
if exist "node_modules\tsx\dist\cli.mjs" goto RUN_NODE_TSX
echo [%date% %time%] Iniciando via npx tsx src/server.ts... >> logs\server_boot.log
call npx.cmd tsx src/server.ts >> logs\server_boot.log 2>> logs\server_boot_error.log
goto AFTER_RUN

:RUN_NODE_DIST
echo [%date% %time%] Iniciando via node dist/server.js (build de producao nativo)... >> logs\server_boot.log
REM Prioriza o node.exe com regra de entrada ativa no Firewall do Windows
set "NODE_BIN="
if exist "C:\Users\label\AppData\Local\Programs\nodejs\node.exe" set "NODE_BIN=C:\Users\label\AppData\Local\Programs\nodejs\node.exe"
if "!NODE_BIN!"=="" if exist "C:\Program Files\nodejs\node.exe" set "NODE_BIN=C:\Program Files\nodejs\node.exe"
if "!NODE_BIN!"=="" set "NODE_BIN=node.exe"

"!NODE_BIN!" dist\server.js >> logs\server_boot.log 2>> logs\server_boot_error.log
goto AFTER_RUN

:RUN_NODE_TSX
echo [%date% %time%] Iniciando via node + tsx src/server.ts (fallback)... >> logs\server_boot.log
if exist "C:\Program Files\nodejs\node.exe" (
    "C:\Program Files\nodejs\node.exe" "node_modules\tsx\dist\cli.mjs" src/server.ts >> logs\server_boot.log 2>> logs\server_boot_error.log
) else (
    node "node_modules\tsx\dist\cli.mjs" src/server.ts >> logs\server_boot.log 2>> logs\server_boot_error.log
)

:AFTER_RUN
set EXIT_CODE=%ERRORLEVEL%
echo [%date% %time%] [ALERTA] Processo encerrado com codigo %EXIT_CODE%. Reiniciando em 5 segundos... >> logs\server_boot_error.log
if "%PCP_BOOT_SINGLE_SHOT%"=="1" exit /b %EXIT_CODE%
timeout /t 5 /nobreak >nul
goto RESTART_LOOP
