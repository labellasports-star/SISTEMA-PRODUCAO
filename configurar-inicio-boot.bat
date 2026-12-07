@echo off
setlocal EnableDelayedExpansion
title Configuracao do Servico de Boot do PCP Industrial Labella Sports

REM ==============================================================================
REM Auto-elevacao de Privilegios para Administrador do Windows (UAC)
REM ==============================================================================
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [INFO] Solicitando privilegios de Administrador para configurar a Tarefa de Boot...
    powershell -Command "Start-Process cmd -ArgumentList '/c \"\"%~f0\"\"' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"
if not exist "backend\logs" mkdir "backend\logs"
set LOG_FILE=%~dp0backend\logs\boot_setup_status.log

echo [%date% %time%] Iniciando configuracao da tarefa de boot... > "%LOG_FILE%"

echo ==============================================================================
echo  CONFIGURACAO DE INICIALIZACAO NO BOOT (PRE-LOGIN) - PCP INDUSTRIAL
echo ==============================================================================
echo.
echo Esta rotina cria a tarefa agendada do Windows 'PCPIndustrial_ServidorCentral'
echo configurada para executar sob a conta NT AUTHORITY\SYSTEM no arranque do sistema (ONSTART).
echo O servidor ficara ativo antes mesmo de qualquer operador fazer login no Windows.
echo.

set "BASE_DIR=%~dp0"
set "SCRIPT_BAT=%~dp0iniciar-servidor-servico.bat"

if not exist "!SCRIPT_BAT!" (
    echo [ERRO] O arquivo '!SCRIPT_BAT!' nao foi encontrado.
    echo [ERRO] O arquivo '!SCRIPT_BAT!' nao foi encontrado. >> "%LOG_FILE%"
    if /i not "%~1"=="--no-pause" pause
    exit /b 1
)

echo [1/3] Registrando Tarefa Agendada no Windows (sem limite de 72h e tolerante a bateria)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$bat = $env:SCRIPT_BAT; $dir = $env:BASE_DIR.TrimEnd([char]92); $arg = '/c ' + [char]34 + $bat + [char]34; $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $arg -WorkingDirectory $dir; $trigger = New-ScheduledTaskTrigger -AtStartup; $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest; $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew; Register-ScheduledTask -TaskName 'PCPIndustrial_ServidorCentral' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Inicializacao automatica pre-login do Servidor Central PCP Industrial (Labella Sports - Porta 4000)' -Force | Out-Null" >> "%LOG_FILE%" 2>&1

if %errorlevel% equ 0 (
    echo [SUCESSO] Tarefa 'PCPIndustrial_ServidorCentral' registrada com sucesso!
    echo [SUCESSO] Tarefa 'PCPIndustrial_ServidorCentral' registrada com sucesso! >> "%LOG_FILE%"
) else (
    echo [ERRO] Falha ao registrar tarefa agendada. Codigo: %errorlevel%
    echo [ERRO] Falha ao registrar tarefa agendada. Codigo: %errorlevel% >> "%LOG_FILE%"
    if /i not "%~1"=="--no-pause" pause
    exit /b %errorlevel%
)

echo.
echo [2/3] Verificando configuracao da tarefa...
schtasks /query /tn "PCPIndustrial_ServidorCentral" /fo LIST /v >> "%LOG_FILE%" 2>&1
schtasks /query /tn "PCPIndustrial_ServidorCentral" /fo LIST /v

echo.
echo [3/3] Removendo atalho legado da pasta Inicializar (shell:startup) se existente...
set STARTUP_SHORTCUT=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PCP-Industrial-Servidor.lnk
if exist "!STARTUP_SHORTCUT!" (
    del /f /q "!STARTUP_SHORTCUT!"
    echo [OK] Atalho legado de pos-login removido para evitar execucao duplicada.
    echo [OK] Atalho legado de pos-login removido. >> "%LOG_FILE%"
) else (
    echo [OK] Nenhum atalho legado encontrado na pasta Startup do usuario.
    echo [OK] Nenhum atalho legado encontrado na pasta Startup do usuario. >> "%LOG_FILE%"
)

echo.
echo ==============================================================================
echo  CONFIGURACAO CONCLUIDA COM SUCESSO!
echo ==============================================================================
echo O servidor agora iniciara automaticamente quando a maquina ligar (antes do login).
echo Logs serao salvos em: backend\logs\server_boot.log
echo Relatorio salvo em: %LOG_FILE%
echo.
if /i not "%~1"=="--no-pause" pause
