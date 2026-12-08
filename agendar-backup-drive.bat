@echo off
setlocal enabledelayedexpansion
title Agendamento de Backup Automatico (12h30 e 18h30 Brasilia) - PCP Industrial

set "BASE_DIR=%~dp0"
set "SCRIPT_BAT=%~dp0executar-backup-drive.bat"
if not exist "%~dp0backend\logs" mkdir "%~dp0backend\logs"
set "LOG_FILE=%~dp0backend\logs\backup_schedule_setup.log"

echo [%date% %time%] Registrando tarefa agendada PCPIndustrial_BackupDrive sob %USERDOMAIN%\%USERNAME%... > "%LOG_FILE%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$bat = $env:SCRIPT_BAT; $dir = $env:BASE_DIR.TrimEnd([char]92); $acct = $env:USERDOMAIN + '\' + $env:USERNAME; " ^
  "$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c ' + [char]34 + $bat + [char]34) -WorkingDirectory $dir; " ^
  "$t1 = New-ScheduledTaskTrigger -Daily -At '12:30'; " ^
  "$t2 = New-ScheduledTaskTrigger -Daily -At '18:30'; " ^
  "$principal = New-ScheduledTaskPrincipal -UserId $acct -LogonType Interactive -RunLevel Limited; " ^
  "$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew; " ^
  "Register-ScheduledTask -TaskName 'PCPIndustrial_BackupDrive' -Action $action -Trigger @($t1, $t2) -Principal $principal -Settings $settings -Description 'Backup completo criptografado (SQLite + uploads + avatares) do PCP Industrial Labella Sports para Google Drive as 12h30 e 18h30 (Brasilia).' -Force | Out-Null; " ^
  "Get-ScheduledTask -TaskName 'PCPIndustrial_BackupDrive' | Select-Object TaskName, State, @{N='User';E={$_.Principal.UserId}}, @{N='Triggers';E={($_.Triggers | ForEach-Object { $_.StartBoundary }) -join ', '}} | Format-List" >> "%LOG_FILE%" 2>&1

set "RC=%ERRORLEVEL%"
type "%LOG_FILE%"
exit /b %RC%
