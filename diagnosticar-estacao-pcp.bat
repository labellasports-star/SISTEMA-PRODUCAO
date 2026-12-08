@echo off
setlocal
title Diagnostico de Conexao - Estacao PCP Industrial Labella Sports
echo ===============================================================================
echo  DIAGNOSTICO DE CONEXAO DA ESTACAO - PCP INDUSTRIAL (192.168.15.15:4000)
echo ===============================================================================
echo.
set "OUT=%USERPROFILE%\Desktop\diagnostico-estacao-pcp.txt"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$out = @(); " ^
  "$out += '=== DIAGNOSTICO ESTACAO PCP INDUSTRIAL ==='; " ^
  "$out += ('Data/Hora: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')); " ^
  "$out += ('Computador/Usuario: ' + $env:COMPUTERNAME + ' / ' + $env:USERDOMAIN + '\' + $env:USERNAME); " ^
  "$out += ''; $out += '--- 1. REDE, IP, GATEWAY, WIFI/VPN ---'; " ^
  "Get-NetIPConfiguration | ForEach-Object { $out += ('Interface=' + $_.InterfaceAlias + ' | IP=' + ($_.IPv4Address.IPAddress -join ',') + ' | GW=' + ($_.IPv4DefaultGateway.NextHop -join ',') + ' | DNS=' + ($_.DNSServer.ServerAddresses -join ',')) }; " ^
  "Get-NetConnectionProfile | ForEach-Object { $out += ('Perfil=' + $_.Name + ' | Alias=' + $_.InterfaceAlias + ' | Categoria=' + $_.NetworkCategory) }; " ^
  "$out += ''; $out += '--- 2. TESTE TCP 192.168.15.15:4000 ---'; " ^
  "$tnc = Test-NetConnection 192.168.15.15 -Port 4000; " ^
  "$out += ('TcpTestSucceeded=' + $tnc.TcpTestSucceeded + ' | PingSucceeded=' + $tnc.PingSucceeded + ' | SourceAddress=' + $tnc.SourceAddress.IPAddress); " ^
  "$out += ''; $out += '--- 3. TESTE HTTP /api/health e /api/app-version (COM PROXY PADRAO vs DIRETO) ---'; " ^
  "foreach ($ep in @('/api/health','/api/app-version')) { " ^
  "  try { $sw=[Diagnostics.Stopwatch]::StartNew(); $r=Invoke-WebRequest -UseBasicParsing ('http://192.168.15.15:4000'+$ep) -TimeoutSec 8; $sw.Stop(); $out += ('[Padrao] '+$ep+' -> HTTP '+$r.StatusCode+' em '+$sw.ElapsedMilliseconds+'ms') } catch { $out += ('[Padrao] '+$ep+' -> ERRO: '+$_.Exception.Message) } " ^
  "  try { $sw=[Diagnostics.Stopwatch]::StartNew(); $req=[Net.HttpWebRequest]::Create('http://192.168.15.15:4000'+$ep); $req.Proxy=$null; $req.Timeout=8000; $res=$req.GetResponse(); $sw.Stop(); $out += ('[SemProxy] '+$ep+' -> HTTP '+([int]$res.StatusCode)+' em '+$sw.ElapsedMilliseconds+'ms'); $res.Close() } catch { $out += ('[SemProxy] '+$ep+' -> ERRO: '+$_.Exception.Message) } " ^
  "}; " ^
  "$out += ''; $out += '--- 4. PROXY WINDOWS (WinINET e WinHTTP) ---'; " ^
  "$inet = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue; " ^
  "$out += ('ProxyEnable=' + $inet.ProxyEnable + ' | ProxyServer=' + $inet.ProxyServer + ' | AutoConfigURL=' + $inet.AutoConfigURL + ' | ProxyOverride=' + $inet.ProxyOverride); " ^
  "$out += (netsh winhttp show proxy | Out-String).Trim(); " ^
  "$out += ''; $out += '--- 5. INSTALACAO LOCAL DO PCP INDUSTRIAL ---'; " ^
  "$dir = Join-Path $env:LOCALAPPDATA 'Programs\LabellaSports\PCPIndustrial'; " ^
  "$out += ('Pasta existe: ' + (Test-Path $dir) + ' (' + $dir + ')'); " ^
  "if (Test-Path (Join-Path $dir 'PCP-Industrial-Labella.exe')) { $fi = Get-Item (Join-Path $dir 'PCP-Industrial-Labella.exe'); $out += ('EXE: ' + $fi.Length + ' bytes | Data=' + $fi.LastWriteTime + ' | Versao=' + $fi.VersionInfo.FileVersion) }; " ^
  "if (Test-Path (Join-Path $dir 'config.json')) { $out += 'config.json:'; $out += (Get-Content (Join-Path $dir 'config.json') -Raw).Trim() }; " ^
  "if (Test-Path (Join-Path $dir 'launcher.log')) { $out += 'Ultimas 12 linhas de launcher.log:'; $out += (Get-Content (Join-Path $dir 'launcher.log') -Tail 12) }; " ^
  "$out | Out-File -FilePath $env:OUT -Encoding UTF8; " ^
  "$out | ForEach-Object { Write-Host $_ }"

echo.
echo ===============================================================================
echo  Relatorio salvo na Area de Trabalho em: %OUT%
echo ===============================================================================
pause
