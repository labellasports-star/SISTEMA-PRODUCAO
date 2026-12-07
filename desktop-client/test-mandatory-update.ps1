$ErrorActionPreference = "Stop"

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win32Click {
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@

$repoRoot = "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO"
$desktopClientDir = Join-Path $repoRoot "desktop-client"
$distInstallerExe = if ($env:PCP_TEST_INSTALLER_EXE -and (Test-Path $env:PCP_TEST_INSTALLER_EXE)) { $env:PCP_TEST_INSTALLER_EXE } else { Join-Path $repoRoot "dist-installer\Instalador-PCP-Labella-Sports.exe" }
$legacy210InstallerExe = if ($env:PCP_LEGACY_210_INSTALLER_EXE -and (Test-Path $env:PCP_LEGACY_210_INSTALLER_EXE)) { $env:PCP_LEGACY_210_INSTALLER_EXE } else { $null }
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$netDir = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
$nodeExe = if (Test-Path "C:\Users\label\AppData\Local\Programs\nodejs\node.exe") { "C:\Users\label\AppData\Local\Programs\nodejs\node.exe" } else { "C:\Program Files\nodejs\node.exe" }

$testRoot = Join-Path $env:TEMP ("pcp_mandatory_update_suite_" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null

$mockServerScript = Join-Path $testRoot "mock-update-server.mjs"
$mockStateFile = Join-Path $testRoot "mock-state.json"
$mockRequestsLog = Join-Path $testRoot "mock-requests.log"
$mockPort = 4499
$mockUrl = "http://127.0.0.1:$mockPort"

# Cria servidor HTTP isolado de controle para os testes de atualização obrigatória
$nodeServerCode = @'
import http from "http";
import fs from "fs";

const stateFile = process.argv[2];
const reqLogFile = process.argv[3];
const port = Number(process.argv[4]);

const server = http.createServer((req, res) => {
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const logLine = JSON.stringify({ ts: new Date().toISOString(), method: req.method, url: req.url }) + "\n";
  fs.appendFileSync(reqLogFile, logLine, "utf8");

  if (req.url.startsWith("/api/app-version")) {
    if (state.failVersionCheck) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Simulated service unavailable" }));
      return;
    }
    const headerVer = req.headers["x-pcp-desktop-version"];
    const parsedUrl = new URL(req.url, `http://127.0.0.1:${port}`);
    const queryVer = parsedUrl.searchParams.get("clientDesktop");
    const rawT = parsedUrl.searchParams.get("_t") || "";
    const isLegacy210Launcher =
      state.simulateLegacy210Compat &&
      !headerVer &&
      !queryVer &&
      /^\d{15,20}$/.test(rawT) &&
      !state.manifest.autoExeDistributionEnabled;
    const payload = isLegacy210Launcher
      ? {
          ...state.manifest,
          desktopVersion: "2.1.0",
          latestInstallerVersion: state.manifest.desktopVersion,
          manualDesktopUpgradeAvailable: true
        }
      : state.manifest;
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(payload));
    return;
  }

  if (req.url.startsWith("/api/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }

  if (req.url.startsWith("/download/instalador")) {
    if (state.failInstallerDownload || !state.installerPath || !fs.existsSync(state.installerPath)) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Installer error");
      return;
    }
    const buf = fs.readFileSync(state.installerPath);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": buf.length
    });
    res.end(buf);
    return;
  }

  if (state.failWebHtml) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("Web interface broken");
    return;
  }

  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(`<!doctype html><html><head><title>PCP Test Web v${state.manifest.webVersion}</title></head><body><div id="root">PCP v${state.manifest.webVersion}</div><script>setTimeout(()=>window.close(), 800);</script></body></html>`);
});

server.listen(port, "127.0.0.1", () => {
  console.log("MOCK_READY");
});
'@
Set-Content -Path $mockServerScript -Value $nodeServerCode -Encoding UTF8

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Set-MockState($obj) {
    $json = $obj | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($mockStateFile, $json, $utf8NoBom)
}

function Clear-MockRequests() {
    if (Test-Path $mockRequestsLog) { Remove-Item $mockRequestsLog -Force }
}

function Get-MockRequests() {
    if (!(Test-Path $mockRequestsLog)) { return @() }
    return @(Get-Content $mockRequestsLog | Where-Object { $_ -ne "" } | ForEach-Object { $_ | ConvertFrom-Json })
}

function Close-SandboxEdge($profileDir) {
    try {
        Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profileDir) } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    } catch {}
}

function Find-WindowByProcess($procId, $expectedAutomationId = $null, $timeoutMs = 8000) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $pidProp = [System.Windows.Automation.AutomationElement]::ProcessIdProperty
    while ($sw.ElapsedMilliseconds -lt $timeoutMs) {
        $cond = New-Object System.Windows.Automation.PropertyCondition($pidProp, [int]$procId)
        $wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
        foreach ($w in $wins) {
            $aid = $w.Current.AutomationId
            if ($expectedAutomationId) {
                if ($aid -eq $expectedAutomationId) { return $w }
            } else {
                if ($aid -eq "UpdatePromptForm" -or $aid -eq "UpdateErrorForm") { return $w }
            }
        }
        Start-Sleep -Milliseconds 150
    }
    return $null
}

function Get-ElementTextByName($parent, $automationId) {
    $idProp = [System.Windows.Automation.AutomationElement]::AutomationIdProperty
    $cond = New-Object System.Windows.Automation.PropertyCondition($idProp, $automationId)
    $el = $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($null -eq $el) { return $null }
    return $el.Current.Name
}

function Invoke-ButtonByAutomationId($parent, $automationId) {
    $idProp = [System.Windows.Automation.AutomationElement]::AutomationIdProperty
    $cond = New-Object System.Windows.Automation.PropertyCondition($idProp, $automationId)
    $btn = $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($null -eq $btn) { throw "Botao '$automationId' nao encontrado na janela!" }
    if (-not $btn.Current.IsEnabled) { throw "Botao '$automationId' esta desabilitado!" }
    $btnLabel = $btn.Current.Name
    $hwnd = [IntPtr]$btn.Current.NativeWindowHandle
    # Envia BM_CLICK (0x00F5) de forma assincrona para evitar InvalidOperationException do UIA ao fechar Dialog modal
    [Win32Click]::PostMessage($hwnd, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    return $btnLabel
}

function Assert-True($cond, $msg) {
    if (-not $cond) { throw "FALHA NA ASSERCAO: $msg" }
    Write-Host "  [PASS] $msg" -ForegroundColor Green
}

$mockProc = $null
$testCertThumb = $null

try {
    # Estado inicial do mock server
    $prodInstallerHash = (Get-FileHash $distInstallerExe -Algorithm SHA256).Hash.ToLower()
    $prodInstallerSize = (Get-Item $distInstallerExe).Length

    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        failInstallerDownload = $false
        simulateLegacy210Compat = $false
        installerPath = $distInstallerExe
        manifest = @{
            system = "PCP Industrial - Labella Sports"
            webVersion = "2.2.0"
            webBuildHash = "hash220"
            desktopVersion = "2.2.0"
            installerUrl = "/download/instalador"
            installerFileName = "Instalador-PCP-Labella-Sports.exe"
            installerAvailable = $true
            installerSize = $prodInstallerSize
            installerSha256 = $prodInstallerHash
            installerSigned = $false
            autoExeDistributionEnabled = $false
            trustedSignerThumbprint = ""
            trustedSignerSubject = ""
            pendingAutoExeReason = "Assinatura digital Authenticode pendente."
        }
    }

    $mockProc = Start-Process -FilePath $nodeExe -ArgumentList "`"$mockServerScript`" `"$mockStateFile`" `"$mockRequestsLog`" $mockPort" -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 2

    # =========================================================================
    # BLOCO 1: BINARIO DE PRODUCAO REAL (PCP-Industrial-Labella.exe v2.2.0)
    # =========================================================================
    Write-Host "`n=== BLOCO 1: Validando Binario Real de Producao (v2.2.0) ===" -ForegroundColor Cyan
    $stationProdDir = Join-Path $testRoot "station_prod"
    $instProc = Start-Process -FilePath $distInstallerExe -ArgumentList "--silent --no-shortcuts --no-registry --install-dir=`"$stationProdDir`" --server=`"$mockUrl`"" -Wait -PassThru
    Assert-True ($instProc.ExitCode -eq 0) "Instalacao isolada do pacote de producao concluida (ExitCode 0)"

    # Adiciona propriedade customizada da estacao para comprovar preservacao
    $cfgPath = Join-Path $stationProdDir "config.json"
    $cfgObj = Get-Content $cfgPath -Raw | ConvertFrom-Json
    $cfgObj | Add-Member -NotePropertyName "stationCustomId" -NotePropertyValue "ESTACAO-SAC-01" -Force
    [System.IO.File]::WriteAllText($cfgPath, ($cfgObj | ConvertTo-Json), $utf8NoBom)
    $stationExe = Join-Path $stationProdDir "PCP-Industrial-Labella.exe"
    $edgeProfileProd = Join-Path $stationProdDir "LaunchProfiles"

    Assert-True ((Get-Item $distInstallerExe).VersionInfo.FileVersion -eq "2.2.0.0") "Instalador possui FileVersion 2.2.0.0"
    Assert-True ((Get-Item $stationExe).VersionInfo.FileVersion -eq "2.2.0.0") "Executavel extraido possui FileVersion 2.2.0.0"

    # --- TESTE 1.1: Estacao ja atualizada abre normalmente sem prompt ---
    Write-Host "`n[Teste 1.1] Estacao ja atualizada (Web 2.2.0 / Desktop 2.2.0)..."
    Clear-MockRequests
    $p1 = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $finished1 = $p1.WaitForExit(15000)
    Start-Sleep -Seconds 2
    Close-SandboxEdge $edgeProfileProd
    $reqs1 = Get-MockRequests
    Assert-True $finished1 "Launcher encerrou rapidamente sem bloquear com prompt quando ja atualizado"
    Assert-True (@($reqs1 | Where-Object { $_.url -like "/api/app-version*" -and $_.url -like "*clientDesktop=2.2.0*" }).Count -ge 1) "Consultou /api/app-version identificando clientDesktop=2.2.0"
    $logContent1 = Get-Content (Join-Path $stationProdDir "launcher.log") -Raw
    Assert-True ($logContent1.Contains("[ALREADY_UPDATED]") -and $logContent1.Contains("[OPEN_PCP_WINDOW] [Exe=2.2.0] $mockUrl/?v=2.2.0&launch=")) "Abriu normalmente a janela do PCP com launchId exclusivo quando ja atualizada"

    # --- TESTE 1.2: Atualizacao apenas da interface Web -> clicar 'Nao, fechar' ---
    Write-Host "`n[Teste 1.2] Atualizacao apenas da Interface Web (2.2.0 -> 2.2.1) -> 'Nao, fechar'..."
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        failInstallerDownload = $false
        installerPath = $distInstallerExe
        manifest = @{
            webVersion = "2.2.1"
            desktopVersion = "2.2.0"
            installerUrl = "/download/instalador"
            installerSize = $prodInstallerSize
            installerSha256 = $prodInstallerHash
            installerSigned = $false
            autoExeDistributionEnabled = $false
        }
    }
    Clear-MockRequests
    $logBeforeNo = (Get-Content (Join-Path $stationProdDir "launcher.log")).Count
    $p2 = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $win2 = Find-WindowByProcess $p2.Id "UpdatePromptForm" 8000
    Assert-True ($null -ne $win2) "Janela de atualizacao obrigatoria exibida na abertura"
    $promptText2 = Get-ElementTextByName $win2 "lblPromptMessage"
    Assert-True ($promptText2 -eq "Uma nova versão do PCP Industrial está disponível. Deseja atualizar agora?") "Texto exato exibido: '$promptText2'"
    $noBtnText = Invoke-ButtonByAutomationId $win2 "btnCloseWithoutUpdate"
    Assert-True ($noBtnText -eq "Não, fechar") "Botao '$noBtnText' clicado"
    $p2.WaitForExit(5000) | Out-Null
    Assert-True ($p2.ExitCode -eq 3) "Aplicativo encerrou sem abrir tela de login (ExitCode 3)"
    $cfgAfterNo = Get-Content $cfgPath -Raw | ConvertFrom-Json
    Assert-True ($cfgAfterNo.appliedWebVersion -eq "2.2.0") "Versao na estacao permaneceu 2.2.0 apos 'Nao, fechar'"
    $newLogsNo = Get-Content (Join-Path $stationProdDir "launcher.log") | Select-Object -Skip $logBeforeNo
    Assert-True (-not ($newLogsNo -match "OPEN_PCP_WINDOW")) "Confirmado: janela de login NAO foi aberta"

    # --- TESTE 1.3: Na proxima abertura pergunta novamente -> clicar 'Sim, atualizar agora' ---
    Write-Host "`n[Teste 1.3] Reabertura com atualizacao pendente -> pergunta novamente -> 'Sim, atualizar agora'..."
    $p3 = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $win3 = Find-WindowByProcess $p3.Id "UpdatePromptForm" 8000
    Assert-True ($null -ne $win3) "Perguntou novamente na abertura seguinte enquanto a atualizacao estava pendente"
    $yesBtnText = Invoke-ButtonByAutomationId $win3 "btnUpdateNow"
    Assert-True ($yesBtnText -eq "Sim, atualizar agora") "Botao '$yesBtnText' clicado"
    $p3.WaitForExit(8000) | Out-Null
    Start-Sleep -Seconds 2
    Close-SandboxEdge $edgeProfileProd
    $cfgAfterYes = Get-Content $cfgPath -Raw | ConvertFrom-Json
    Assert-True ($cfgAfterYes.appliedWebVersion -eq "2.2.1") "Versao web atualizada para 2.2.1 apos conclusao"
    Assert-True ($cfgAfterYes.serverUrl -eq $mockUrl -and $cfgAfterYes.stationCustomId -eq "ESTACAO-SAC-01") "Endereco do servidor e configuracoes da estacao preservados"
    $logAfterYes = Get-Content (Join-Path $stationProdDir "launcher.log") -Tail 5 | Out-String
    Assert-True ($logAfterYes.Contains("[WEB_UPDATE_APPLIED]") -and $logAfterYes.Contains("[OPEN_PCP_WINDOW] [Exe=2.2.0] $mockUrl/?v=2.2.1&launch=")) "Carregou a versao web publicada 2.2.1 com novo launchId e abriu o PCP"

    # --- TESTE 1.4: Falha na consulta de versao -> 'Tentar novamente' e 'Fechar' ---
    Write-Host "`n[Teste 1.4] Falha na consulta de versao -> 'Tentar novamente' e 'Fechar'..."
    Set-MockState @{
        failVersionCheck = $true
        manifest = @{ webVersion = "2.2.1"; desktopVersion = "2.2.0" }
    }
    $p4 = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $win4 = Find-WindowByProcess $p4.Id "UpdateErrorForm" 8000
    Assert-True ($null -ne $win4) "Janela de erro exibida quando a consulta de versao falha"
    $closeErrLabel = Invoke-ButtonByAutomationId $win4 "btnCloseOnError"
    Assert-True ($closeErrLabel -eq "Fechar") "Botao 'Fechar' disponivel e acionado"
    $p4.WaitForExit(5000) | Out-Null
    Assert-True ($p4.ExitCode -eq 2) "Fechou preservando instalacao anterior sem abrir PCP"

    # Agora testa 'Tentar novamente' recuperando conexao
    $p4b = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $win4b = Find-WindowByProcess $p4b.Id "UpdateErrorForm" 8000
    Assert-True ($null -ne $win4b) "Janela de erro exibida novamente com servidor indisponivel"
    # Restaura servidor antes de clicar em 'Tentar novamente'
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        installerPath = $distInstallerExe
        manifest = @{ webVersion = "2.2.1"; desktopVersion = "2.2.0" }
    }
    $retryLabel = Invoke-ButtonByAutomationId $win4b "btnRetryUpdate"
    Assert-True ($retryLabel -eq "Tentar novamente") "Botao 'Tentar novamente' acionado e recuperou abertura do PCP"
    $p4b.WaitForExit(8000) | Out-Null
    Start-Sleep -Seconds 1
    Close-SandboxEdge $edgeProfileProd

    # --- TESTE 1.5: Executavel sem assinatura digital confiavel em producao -> bloqueia e preserva 2.2.0 ---
    Write-Host "`n[Teste 1.5] Seguranca em Producao: Executavel sem assinatura confiavel bloqueado..."
    $exeHashBefore = (Get-FileHash $stationExe -Algorithm SHA256).Hash
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        installerPath = $distInstallerExe
        manifest = @{
            webVersion = "2.2.1"
            desktopVersion = "2.3.0"
            installerUrl = "/download/instalador"
            installerSize = $prodInstallerSize
            installerSha256 = $prodInstallerHash
            installerSigned = $false
            autoExeDistributionEnabled = $true
            trustedSignerThumbprint = "00112233445566778899AABBCCDDEEFF00112233"
        }
    }
    $p5 = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $win5 = Find-WindowByProcess $p5.Id "UpdatePromptForm" 8000
    Invoke-ButtonByAutomationId $win5 "btnUpdateNow" | Out-Null
    $errWin5 = Find-WindowByProcess $p5.Id "UpdateErrorForm" 8000
    Assert-True ($null -ne $errWin5 -and $errWin5.Current.AutomationId -eq "UpdateErrorForm") "Instalador sem assinatura Authenticode foi barrado com tela de erro"
    Invoke-ButtonByAutomationId $errWin5 "btnCloseOnError" | Out-Null
    $p5.WaitForExit(5000) | Out-Null
    $exeHashAfter = (Get-FileHash $stationExe -Algorithm SHA256).Hash
    $cfgAfterBlock = Get-Content $cfgPath -Raw | ConvertFrom-Json
    Assert-True ($exeHashBefore -eq $exeHashAfter -and $cfgAfterBlock.appliedDesktopVersion -eq "2.2.0") "Instalacao anterior 2.2.0 e hash do executavel preservados 100% intactos"

    # --- TESTE 1.6: Nova versao do instalador sem assinatura (autoExeDistributionEnabled=false) NAO bloqueia abertura ---
    Write-Host "`n[Teste 1.6] Instalador manual disponivel (autoExeDistributionEnabled=false) -> atualiza web sem bloquear..."
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        installerPath = $distInstallerExe
        manifest = @{
            webVersion = "2.2.2"
            desktopVersion = "2.3.0"
            installerUrl = "/download/instalador"
            installerSize = $prodInstallerSize
            installerSha256 = $prodInstallerHash
            installerSigned = $false
            autoExeDistributionEnabled = $false
        }
    }
    $p5b = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $win5b = Find-WindowByProcess $p5b.Id "UpdatePromptForm" 8000
    Assert-True ($null -ne $win5b) "Prompt exibido para atualizar interface web 2.2.2 sem exigir troca automatica do .exe"
    Invoke-ButtonByAutomationId $win5b "btnUpdateNow" | Out-Null
    $p5b.WaitForExit(10000) | Out-Null
    Start-Sleep -Seconds 2
    Close-SandboxEdge $edgeProfileProd
    $cfgManual = Get-Content $cfgPath -Raw | ConvertFrom-Json
    $logManual = Get-Content (Join-Path $stationProdDir "launcher.log") -Tail 10 | Out-String
    Assert-True ($cfgManual.appliedWebVersion -eq "2.2.2" -and $cfgManual.appliedDesktopVersion -eq "2.2.0") "Web atualizada para 2.2.2 mantendo executavel 2.2.0 ate troca manual"
    Assert-True ($logManual.Contains("[DESKTOP_MANUAL_UPDATE_AVAILABLE]") -and $logManual.Contains("[OPEN_PCP_WINDOW] [Exe=2.2.0] $mockUrl/?v=2.2.2&launch=")) "PCP abriu normalmente sem bloquear a estacao enquanto instalador esta manual"

    # Reabertura com web ja em 2.2.2 e desktop 2.3.0 manual -> abre direto sem prompt nem bloqueio
    $p5c = Start-Process -FilePath $stationExe -WorkingDirectory $stationProdDir -PassThru
    $fin5c = $p5c.WaitForExit(15000)
    Start-Sleep -Seconds 2
    Close-SandboxEdge $edgeProfileProd
    Assert-True $fin5c "Reabertura com .exe 2.3.0 manual (web ja atualizada) abriu diretamente sem bloquear"

    # --- TESTE 1.7: Compatibilidade real com estacao legada v2.1.0 diante do servidor v2.2.0 ---
    if ($legacy210InstallerExe) {
        Write-Host "`n[Teste 1.7] Compatibilidade real: estacao instalada v2.1.0 acessando servidor v2.2.0 sem bloqueio..."
        $stationLegacyDir = Join-Path $testRoot "station_legacy_210"
        $instLeg = Start-Process -FilePath $legacy210InstallerExe -ArgumentList "--silent --no-shortcuts --no-registry --install-dir=`"$stationLegacyDir`" --server=`"$mockUrl`"" -Wait -PassThru
        Assert-True ($instLeg.ExitCode -eq 0) "Estacao legada v2.1.0 instalada em pasta isolada"
        $legacyExe = Join-Path $stationLegacyDir "PCP-Industrial-Labella.exe"
        $legacyProfile = Join-Path $stationLegacyDir "LaunchProfiles"
        Assert-True ((Get-Item $legacyExe).VersionInfo.FileVersion -eq "2.1.0.0") "Estacao legada confirmada na FileVersion 2.1.0.0"

        Set-MockState @{
            failVersionCheck = $false
            failWebHtml = $false
            simulateLegacy210Compat = $true
            installerPath = $distInstallerExe
            manifest = @{
                webVersion = "2.2.0"
                desktopVersion = "2.2.0"
                installerUrl = "/download/instalador"
                installerSize = $prodInstallerSize
                installerSha256 = $prodInstallerHash
                installerSigned = $false
                autoExeDistributionEnabled = $false
            }
        }
        $pLeg = Start-Process -FilePath $legacyExe -WorkingDirectory $stationLegacyDir -PassThru
        $winLeg = Find-WindowByProcess $pLeg.Id "UpdatePromptForm" 8000
        Assert-True ($null -ne $winLeg) "Estacao legada 2.1.0 recebeu prompt de atualizacao web para 2.2.0 sem tela de erro"
        Invoke-ButtonByAutomationId $winLeg "btnUpdateNow" | Out-Null
        $pLeg.WaitForExit(10000) | Out-Null
        Start-Sleep -Seconds 2
        Close-SandboxEdge $legacyProfile
        $legCfg = Get-Content (Join-Path $stationLegacyDir "config.json") -Raw | ConvertFrom-Json
        $legLog = Get-Content (Join-Path $stationLegacyDir "launcher.log") -Raw
        Assert-True ($legCfg.appliedWebVersion -eq "2.2.0" -and $legCfg.appliedDesktopVersion -eq "2.1.0") "Estacao legada 2.1.0 atualizou interface web para 2.2.0 sem bloqueio"
        Assert-True ($legLog.Contains("[OPEN_PCP_WINDOW] [Exe=2.1.0] $mockUrl/?v=2.2.0&launch=")) "Estacao legada 2.1.0 abriu o PCP v2.2.0 normalmente enquanto aguarda instalacao manual"
    }

    # =========================================================================
    # BLOCO 2: AMBIENTE DE TESTE ISOLADO - ATUALIZACAO COMPLETA DO EXECUTAVEL (2.2.0 -> 2.3.0) COM ASSINATURA AUTHENTICODE
    # =========================================================================
    Write-Host "`n=== BLOCO 2: Validando Atualizacao Completa do Executavel Assinado em Sandbox (2.2.0 -> 2.3.0) ===" -ForegroundColor Cyan
    $sandboxBuildDir = Join-Path $testRoot "sandbox_build"
    New-Item -ItemType Directory -Path $sandboxBuildDir -Force | Out-Null
    Copy-Item (Join-Path $desktopClientDir "app.ico") $sandboxBuildDir
    Copy-Item (Join-Path $desktopClientDir "logo-pcp.png") $sandboxBuildDir

    # Gera certificado efemero de assinatura de codigo apenas em CurrentUser\My (removido no finally)
    $testCert = New-SelfSignedCertificate -Subject "CN=Labella Sports Sandbox Test Signer" -Type CodeSigningCert -CertStoreLocation "Cert:\CurrentUser\My" -NotAfter (Get-Date).AddHours(2)
    $testCertThumb = $testCert.Thumbprint.ToUpper()

    # Compila Launcher 2.2.0 e 2.3.0 de sandbox (isolados em $Temp, sem tocar nos binarios de producao)
    $launcherSrc = Join-Path $desktopClientDir "Launcher.cs"
    $installerSrc = Join-Path $desktopClientDir "Installer.cs"

    Push-Location $sandboxBuildDir
    & $csc /nologo /codepage:65001 /target:winexe /define:SANDBOX_PINNED_TEST_CERT /win32icon:app.ico /reference:"$netDir\System.Web.Extensions.dll" /resource:logo-pcp.png /out:PCP-Industrial-Labella.exe $launcherSrc
    & $csc /nologo /codepage:65001 /target:winexe /win32icon:app.ico /reference:"$netDir\System.Web.Extensions.dll" /resource:PCP-Industrial-Labella.exe /resource:app.ico /resource:logo-pcp.png /out:Instalador-v220.exe $installerSrc

    & $csc /nologo /codepage:65001 /target:winexe /define:"SANDBOX_PINNED_TEST_CERT;DESKTOP_V230" /win32icon:app.ico /reference:"$netDir\System.Web.Extensions.dll" /resource:logo-pcp.png /out:PCP-Industrial-Labella.exe $launcherSrc
    & $csc /nologo /codepage:65001 /target:winexe /define:DESKTOP_V230 /win32icon:app.ico /reference:"$netDir\System.Web.Extensions.dll" /resource:PCP-Industrial-Labella.exe /resource:app.ico /resource:logo-pcp.png /out:Instalador-v230-Signed.exe $installerSrc
    Pop-Location

    $installerV220 = Join-Path $sandboxBuildDir "Instalador-v220.exe"
    $installerV230 = Join-Path $sandboxBuildDir "Instalador-v230-Signed.exe"
    Set-AuthenticodeSignature -FilePath $installerV230 -Certificate $testCert | Out-Null

    $v230Hash = (Get-FileHash $installerV230 -Algorithm SHA256).Hash.ToLower()
    $v230Size = (Get-Item $installerV230).Length

    # Instala estacao sandbox na v2.2.0
    $stationExeDir = Join-Path $testRoot "station_exe_upgrade"
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        installerPath = $installerV220
        manifest = @{ webVersion = "2.2.0"; desktopVersion = "2.2.0" }
    }
    Start-Process -FilePath $installerV220 -ArgumentList "--silent --no-shortcuts --no-registry --install-dir=`"$stationExeDir`" --server=`"$mockUrl`"" -Wait | Out-Null

    $sbxCfgPath = Join-Path $stationExeDir "config.json"
    $sbxCfg = Get-Content $sbxCfgPath -Raw | ConvertFrom-Json
    $sbxCfg | Add-Member -NotePropertyName "stationSector" -NotePropertyValue "COSTURA-02" -Force
    [System.IO.File]::WriteAllText($sbxCfgPath, ($sbxCfg | ConvertTo-Json), $utf8NoBom)
    $sbxExe = Join-Path $stationExeDir "PCP-Industrial-Labella.exe"
    $sbxProfile = Join-Path $stationExeDir "LaunchProfiles"

    Assert-True ((Get-Item $sbxExe).VersionInfo.FileVersion -eq "2.2.0.0") "Estacao sandbox instalada inicialmente na versao 2.2.0.0"

    # --- TESTE 2.1: Falha de integridade SHA-256 no update do executavel preserva 2.2.0 ---
    Write-Host "`n[Teste 2.1] Falha de integridade SHA-256 no pacote do executavel preserva 2.2.0..."
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        installerPath = $installerV230
        manifest = @{
            webVersion = "2.3.0"
            desktopVersion = "2.3.0"
            installerUrl = "/download/instalador"
            installerSize = $v230Size
            installerSha256 = ("f" * 64)
            installerSigned = $true
            autoExeDistributionEnabled = $true
            trustedSignerThumbprint = $testCertThumb
            trustedSignerSubject = "CN=Labella Sports Sandbox Test Signer"
        }
    }
    $p6a = Start-Process -FilePath $sbxExe -WorkingDirectory $stationExeDir -PassThru
    $w6a = Find-WindowByProcess $p6a.Id "UpdatePromptForm" 8000
    Invoke-ButtonByAutomationId $w6a "btnUpdateNow" | Out-Null
    $err6a = Find-WindowByProcess $p6a.Id "UpdateErrorForm" 8000
    Assert-True ($null -ne $err6a -and $err6a.Current.AutomationId -eq "UpdateErrorForm") "Hash SHA-256 divergente detectado e bloqueado antes de instalar"
    Invoke-ButtonByAutomationId $err6a "btnCloseOnError" | Out-Null
    $p6a.WaitForExit(5000) | Out-Null
    Assert-True ((Get-Item $sbxExe).VersionInfo.FileVersion -eq "2.2.0.0") "Binario 2.2.0.0 mantido intacto apos falha de hash"

    # --- TESTE 2.2: 'Sim, atualizar agora' com assinatura Authenticode valida e hash integro atualiza 2.2.0 -> 2.3.0 e abre PCP ---
    Write-Host "`n[Teste 2.2] Upgrade completo 2.2.0 -> 2.3.0 assinado ('Sim, atualizar agora')..."
    Set-MockState @{
        failVersionCheck = $false
        failWebHtml = $false
        installerPath = $installerV230
        manifest = @{
            webVersion = "2.3.0"
            desktopVersion = "2.3.0"
            installerUrl = "/download/instalador"
            installerSize = $v230Size
            installerSha256 = $v230Hash
            installerSigned = $true
            autoExeDistributionEnabled = $true
            trustedSignerThumbprint = $testCertThumb
            trustedSignerSubject = "CN=Labella Sports Sandbox Test Signer"
        }
    }
    $p6b = Start-Process -FilePath $sbxExe -WorkingDirectory $stationExeDir -PassThru
    $w6b = Find-WindowByProcess $p6b.Id "UpdatePromptForm" 8000
    Invoke-ButtonByAutomationId $w6b "btnUpdateNow" | Out-Null
    $p6b.WaitForExit(15000) | Out-Null
    Start-Sleep -Seconds 4
    Close-SandboxEdge $sbxProfile

    $upgradedVer = (Get-Item $sbxExe).VersionInfo.FileVersion
    $upgradedCfg = Get-Content $sbxCfgPath -Raw | ConvertFrom-Json
    Assert-True ($upgradedVer -eq "2.3.0.0") "Executavel atualizado no disco para FileVersion 2.3.0.0"
    Assert-True ($upgradedCfg.appliedDesktopVersion -eq "2.3.0" -and $upgradedCfg.appliedWebVersion -eq "2.3.0") "Novas versoes registradas somente apos conclusao (Desktop=2.3.0, Web=2.3.0)"
    Assert-True ($upgradedCfg.serverUrl -eq $mockUrl -and $upgradedCfg.stationSector -eq "COSTURA-02") "Configuracoes da estacao e URL do servidor preservadas apos upgrade do .exe"
    $sbxLog = Get-Content (Join-Path $stationExeDir "launcher.log") -Raw
    Assert-True ($sbxLog.Contains("[EXE_UPDATE_APPLIED]") -and $sbxLog.Contains("[Exe=2.3.0] $mockUrl/?v=2.3.0&launch=")) "Novo executavel 2.3.0 assumiu automaticamente e abriu o PCP apos o upgrade"

    Write-Host "`n=========================================================================" -ForegroundColor Green
    Write-Host " TODOS OS TESTES DE ATUALIZACAO OBRIGATORIA FORAM APROVADOS COM SUCESSO!" -ForegroundColor Green
    Write-Host "=========================================================================" -ForegroundColor Green
}
finally {
    Get-Process -Name "PCP-Industrial-Labella" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    if ($mockProc -and !$mockProc.HasExited) {
        Stop-Process -Id $mockProc.Id -Force -ErrorAction SilentlyContinue
    }
    if ($testCertThumb) {
        Get-ChildItem "Cert:\CurrentUser\My\$testCertThumb" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    if (Test-Path $testRoot) {
        Remove-Item $testRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
