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

echo ==============================================================================
echo  CONFIGURACAO DE INICIALIZACAO NO BOOT (PRE-LOGIN) - PCP INDUSTRIAL
echo ==============================================================================
echo.
echo Esta rotina cria a tarefa agendada do Windows 'PCPIndustrial_ServidorCentral'
echo configurada para executar sob a conta NT AUTHORITY\SYSTEM no arranque do sistema (ONSTART).
echo O servidor ficara ativo antes mesmo de qualquer operador fazer login no Windows.
echo.

set SCRIPT_BAT=%~dp0iniciar-servidor-servico.bat

if not exist "!SCRIPT_BAT!" (
    echo [ERRO] O arquivo '!SCRIPT_BAT!' nao foi encontrado.
    pause
    exit /b 1
)

echo [1/3] Registrando Tarefa Agendada no Windows...
schtasks /create /tn "PCPIndustrial_ServidorCentral" /tr "cmd.exe /c \"\"!SCRIPT_BAT!\"\"" /sc onstart /ru "SYSTEM" /rl highest /f

if %errorlevel% equ 0 (
    echo [SUCESSO] Tarefa 'PCPIndustrial_ServidorCentral' registrada com sucesso!
) else (
    echo [ERRO] Falha ao registrar tarefa agendada. Codigo: %errorlevel%
    pause
    exit /b %errorlevel%
)

echo.
echo [2/3] Verificando configuracao da tarefa...
schtasks /query /tn "PCPIndustrial_ServidorCentral" /fo LIST /v

echo.
echo [3/3] Removendo atalho legado da pasta Inicializar (shell:startup) se existente...
set STARTUP_SHORTCUT=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PCP-Industrial-Servidor.lnk
if exist "!STARTUP_SHORTCUT!" (
    del /f /q "!STARTUP_SHORTCUT!"
    echo [OK] Atalho legado de pos-login removido para evitar execucao duplicada.
) else (
    echo [OK] Nenhum atalho legado encontrado na pasta Startup do usuario.
)

echo.
echo ==============================================================================
echo  CONFIGURACAO CONCLUIDA COM SUCESSO!
echo ==============================================================================
echo O servidor agora iniciara automaticamente quando a maquina ligar (antes do login).
echo Logs serao salvos em: backend\logs\server_boot.log
echo.
pause
