@echo off
setlocal
title Configurar Firewall Windows - PCP Industrial Labella Sports
echo ===============================================================================
echo  CONFIGURACAO DE FIREWALL WINDOWS - PCP INDUSTRIAL LABELLA SPORTS
echo  Restricao Rigorosa a Sub-rede Fabril: 192.168.15.0/24 e LocalSubnet
echo ===============================================================================

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [Elevacao Necessaria] Solicitando permissoes de Administrador via UAC...
    powershell -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"
if not exist "backend\logs" mkdir "backend\logs"
set LOG_FILE=%~dp0backend\logs\firewall_status.log

echo [%date% %time%] Aplicando restricao de sub-rede... > "%LOG_FILE%"

echo [1/5] Restringindo regras existentes de "node.exe" para a sub-rede autorizada...
netsh advfirewall firewall set rule name="node.exe" new edge=no remoteip=192.168.15.0/24,LocalSubnet >> "%LOG_FILE%" 2>&1

echo [2/5] Restringindo regras existentes de "Node.js JavaScript Runtime" para a sub-rede autorizada...
netsh advfirewall firewall set rule name="Node.js JavaScript Runtime" new edge=no remoteip=192.168.15.0/24,LocalSubnet >> "%LOG_FILE%" 2>&1

echo [3/5] Removendo regras anteriores da porta 4000 se existirem...
netsh advfirewall firewall delete rule name="PCP Industrial - Servidor Central (Porta 4000)" >nul 2>&1
netsh advfirewall firewall delete rule name="Node.js Program Files (Porta 4000)" >nul 2>&1

echo [4/5] Criando regra de entrada dedicada para porta 4000 restrita a sub-rede da fabrica...
netsh advfirewall firewall add rule name="PCP Industrial - Servidor Central (Porta 4000)" dir=in action=allow protocol=TCP localport=4000 remoteip=192.168.15.0/24,LocalSubnet >> "%LOG_FILE%" 2>&1

echo [5/5] Garantindo regra para o binario de node.exe em Program Files...
if exist "C:\Program Files\nodejs\node.exe" netsh advfirewall firewall add rule name="Node.js Program Files (Porta 4000)" dir=in action=allow protocol=TCP program="C:\Program Files\nodejs\node.exe" localport=4000 remoteip=192.168.15.0/24,LocalSubnet >> "%LOG_FILE%" 2>&1

echo. >> "%LOG_FILE%"
echo === REGRAS EFETIVAS APOS APLICACAO === >> "%LOG_FILE%"
netsh advfirewall firewall show rule name="PCP Industrial - Servidor Central (Porta 4000)" verbose >> "%LOG_FILE%" 2>&1
netsh advfirewall firewall show rule name="Node.js Program Files (Porta 4000)" verbose >> "%LOG_FILE%" 2>&1
netsh advfirewall firewall show rule name="Node.js JavaScript Runtime" verbose >> "%LOG_FILE%" 2>&1
netsh advfirewall firewall show rule name="node.exe" verbose >> "%LOG_FILE%" 2>&1

echo.
echo ===============================================================================
echo  Regras configuradas com sucesso no Firewall do Windows!
echo  Relatorio salvo em: %LOG_FILE%
echo ===============================================================================
type "%LOG_FILE%"
if /i not "%~1"=="--no-pause" pause
