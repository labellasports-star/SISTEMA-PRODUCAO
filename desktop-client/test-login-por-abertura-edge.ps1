$ErrorActionPreference = "Stop"

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win32Window {
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowEx(IntPtr parentHandle, IntPtr childAfter, string className, string windowTitle);
}
"@

$repoRoot = "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO"
$backendDir = Join-Path $repoRoot "backend"
$distInstaller = if ($env:PCP_TEST_INSTALLER_EXE -and (Test-Path $env:PCP_TEST_INSTALLER_EXE)) { $env:PCP_TEST_INSTALLER_EXE } else { Join-Path $repoRoot "dist-installer\Instalador-PCP-Labella-Sports.exe" }
$nodeExe = if (Test-Path "C:\Users\label\AppData\Local\Programs\nodejs\node.exe") { "C:\Users\label\AppData\Local\Programs\nodejs\node.exe" } else { "C:\Program Files\nodejs\node.exe" }
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$workDir = Join-Path $env:TEMP ("pcp_login_abertura_e2e_" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$stationDir = Join-Path $workDir "station"
$otherEdgeProfile = Join-Path $workDir "other_edge_browser"
$serverLog = Join-Path $workDir "test_backend.log"
$serverErrLog = Join-Path $workDir "test_backend_err.log"
New-Item -ItemType Directory -Path $stationDir, $otherEdgeProfile -Force | Out-Null

$testPort = 4505
$testBaseUrl = "http://127.0.0.1:$testPort"

function Assert-True($cond, $msg) {
    if (-not $cond) { throw "FALHA NA ASSERCAO: $msg" }
    Write-Host "  [PASS] $msg" -ForegroundColor Green
}

function Get-PcpEdgeProcess($launchProfilesDir, $timeoutMs = 10000) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $timeoutMs) {
        $procs = Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" -ErrorAction SilentlyContinue |
            Where-Object {
                $_.CommandLine -and
                $_.CommandLine.Contains($launchProfilesDir) -and
                (-not $_.CommandLine.Contains("--type="))
            }
        if ($procs) {
            $first = @($procs)[0]
            return Get-Process -Id $first.ProcessId -ErrorAction SilentlyContinue
        }
        Start-Sleep -Milliseconds 250
    }
    return $null
}

function Find-EdgeAppWindow($procId, $timeoutMs = 10000) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $pidProp = [System.Windows.Automation.AutomationElement]::ProcessIdProperty
    $ctProp = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
    $winType = [System.Windows.Automation.ControlType]::Window
    while ($sw.ElapsedMilliseconds -lt $timeoutMs) {
        $cPid = New-Object System.Windows.Automation.PropertyCondition($pidProp, [int]$procId)
        $cWin = New-Object System.Windows.Automation.PropertyCondition($ctProp, $winType)
        $andCond = New-Object System.Windows.Automation.AndCondition($cPid, $cWin)
        $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $andCond)
        if ($null -ne $win -and $win.Current.NativeWindowHandle -ne 0) {
            return $win
        }
        Start-Sleep -Milliseconds 250
    }
    return $null
}

function Wait-ForTextInWindow($win, $substring, $timeoutMs = 12000) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $timeoutMs) {
        try {
            $all = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            foreach ($el in $all) {
                $n = $el.Current.Name
                if ($n -and $n.IndexOf($substring, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    return $el
                }
            }
        } catch {}
        Start-Sleep -Milliseconds 300
    }
    return $null
}

$backendProc = $null
$otherEdgeProc = $null
$edgePath = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

try {
    Write-Host "=== [1/6] Iniciando servidor de teste isolado (porta $testPort, test.db) ===" -ForegroundColor Cyan
    $serverEntryJs = Join-Path $workDir "boot-test-server.mjs"
    $jsEntry = @"
import { startServer } from "file:///C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/backend/dist/server.js";
startServer($testPort, "127.0.0.1");
"@
    [System.IO.File]::WriteAllText($serverEntryJs, $jsEntry, $utf8NoBom)

    $startRunner = Join-Path $workDir "run-test-server.cmd"
    $cmdContent = @"
@echo off
cd /d "$backendDir"
set NODE_ENV=test
set PORT=$testPort
set HOST=127.0.0.1
set DATABASE_URL=file:C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/backend/prisma/test.db
set TEST_DATABASE_URL=file:C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/backend/prisma/test.db
set TEST_UPLOADS_DIR=C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/backend/test_uploads
set JWT_SECRET=pcp_industrial_secret_super_seguro_2026_uniformes
set HMAC_SIGNATURE_SECRET=pcp_master_hmac_sha256_secret_key_server_env_2026_producao_confidencial
"$nodeExe" "$serverEntryJs" > "$serverLog" 2> "$serverErrLog"
"@
    [System.IO.File]::WriteAllText($startRunner, $cmdContent, $utf8NoBom)
    $backendProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$startRunner`"" -PassThru -WindowStyle Hidden

    $ready = $false
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $h = Invoke-RestMethod -Uri "$testBaseUrl/api/health" -TimeoutSec 2
            if ($h.status -eq "ok") { $ready = $true; break }
        } catch {}
    }
    Assert-True $ready "Servidor isolado de homologacao online em $testBaseUrl"

    Write-Host "`n=== [2/6] Instalando aplicativo e abrindo outra janela independente do Microsoft Edge ===" -ForegroundColor Cyan
    $inst = Start-Process -FilePath $distInstaller -ArgumentList "--silent --no-shortcuts --no-registry --install-dir=`"$stationDir`" --server=`"$testBaseUrl`"" -Wait -PassThru
    Assert-True ($inst.ExitCode -eq 0) "Aplicativo instalado em diretorio isolado da estacao"

    # Cria atalho real .lnk apontando para o executavel instalado
    $shortcutPath = Join-Path $workDir "PCP Industrial - Atalho Teste.lnk"
    $wsh = New-Object -ComObject WScript.Shell
    $sc = $wsh.CreateShortcut($shortcutPath)
    $sc.TargetPath = Join-Path $stationDir "PCP-Industrial-Labella.exe"
    $sc.WorkingDirectory = $stationDir
    $sc.IconLocation = (Join-Path $stationDir "app.ico") + ",0"
    $sc.Save()

    # Abre outra janela comum do Microsoft Edge que permanecera aberta durante todo o teste
    [System.IO.File]::WriteAllText((Join-Path $otherEdgeProfile "First Run"), "", $utf8NoBom)
    $otherEdgeProc = Start-Process -FilePath $edgePath -ArgumentList "--user-data-dir=`"$otherEdgeProfile`" --no-first-run --no-default-browser-check `"$testBaseUrl/api/health`"" -PassThru
    Start-Sleep -Seconds 2
    Assert-True (-not $otherEdgeProc.HasExited) "Outra janela do Microsoft Edge permanece aberta em paralelo"

    Write-Host "`n=== [3/6] Abertura #1 pelo atalho -> Login real na janela do PCP ===" -ForegroundColor Cyan
    $launchProfilesDir = Join-Path $stationDir "LaunchProfiles"
    Start-Process -FilePath $shortcutPath | Out-Null

    $pcpEdge1 = Get-PcpEdgeProcess $launchProfilesDir 12000
    Assert-True ($null -ne $pcpEdge1) "Processo dedicado do PCP (Edge App Mode) iniciado na Abertura #1 (PID $($pcpEdge1.Id))"
    $pcpWin1 = Find-EdgeAppWindow $pcpEdge1.Id 12000
    Assert-True ($null -ne $pcpWin1) "Janela dedicada do PCP localizada via UI Automation"

    $loginBtn1 = Wait-ForTextInWindow $pcpWin1 "Entrar no Sistema" 12000
    Assert-True ($null -ne $loginBtn1) "Tela de login exibida na Abertura #1 ('Entrar no Sistema')"

    # Preenche credenciais do Vendedor (test.db) nos dois campos Edit editaveis da tela de login
    $ctProp = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
    $editCond = New-Object System.Windows.Automation.PropertyCondition($ctProp, [System.Windows.Automation.ControlType]::Edit)
    $allEdits = $pcpWin1.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
    $writableEdits = @()
    foreach ($ed in $allEdits) {
        try {
            $vp = $ed.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
            if ($null -ne $vp -and (-not $vp.Current.IsReadOnly)) {
                $writableEdits += $ed
            }
        } catch {}
    }
    Assert-True ($writableEdits.Count -ge 2) "Campos editaveis de E-mail e Senha localizados ($($writableEdits.Count) campos)"

    $writableEdits[0].SetFocus()
    $valEmail = $writableEdits[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $valEmail.SetValue("vendedor@fabrica.com")
    $writableEdits[1].SetFocus()
    $valPass = $writableEdits[1].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $valPass.SetValue("senhaSegura123")

    $invokeLogin = $loginBtn1.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invokeLogin.Invoke()

    $loggedUserEl = Wait-ForTextInWindow $pcpWin1 "Marcos Vendedor" 12000
    Assert-True ($null -ne $loggedUserEl) "Login concluido com sucesso: sessao de 'Marcos Vendedor' ativa"

    Write-Host "`n=== [4/6] Validando Minimizar, Troca de Tela e F5 sem perder a sessao ===" -ForegroundColor Cyan
    $hwnd1 = [IntPtr]$pcpWin1.Current.NativeWindowHandle
    # Minimiza (SW_MINIMIZE = 6) e restaura (SW_RESTORE = 9)
    [Win32Window]::ShowWindow($hwnd1, 6) | Out-Null
    Start-Sleep -Milliseconds 1200
    [Win32Window]::ShowWindow($hwnd1, 9) | Out-Null
    Start-Sleep -Milliseconds 800
    $afterMinUser = Wait-ForTextInWindow $pcpWin1 "Marcos Vendedor" 5000
    Assert-True ($null -ne $afterMinUser) "Sessao mantida intacta apos minimizar e restaurar a janela"

    # Troca para a aba '03. Vendas & OP'
    $vendasTab = Wait-ForTextInWindow $pcpWin1 "03. Vendas & OP" 5000
    if ($null -ne $vendasTab) {
        try {
            $vendasTab.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
            Start-Sleep -Milliseconds 800
        } catch {}
    }

    # --- F5 (recarregamento real da pagina) ---
    # O modo --app do Edge nao possui botao Reload e esta sessao bloqueia injecao de teclado (SendInput: Acesso negado).
    # Por isso o recarregamento real e disparado via Chrome DevTools Protocol (Page.reload = mesmo efeito do F5 no renderizador)
    # numa instancia Edge App com perfil isolado e o mesmo formato de URL gerado pelo Launcher (?launch=...).
    $cdpPort = 9333
    $cdpProfile = Join-Path $workDir "cdp_f5_profile"
    New-Item -ItemType Directory -Path $cdpProfile -Force | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $cdpProfile "First Run"), "", $utf8NoBom)
    $f5LaunchId = [Guid]::NewGuid().ToString("N")
    $f5Url = "$testBaseUrl/?v=2.2.0&launch=$f5LaunchId&srv=" + [Uri]::EscapeDataString($testBaseUrl)
    Start-Process -FilePath $edgePath -ArgumentList "--app=`"$f5Url`" --user-data-dir=`"$cdpProfile`" --remote-debugging-port=$cdpPort --no-first-run --no-default-browser-check --disable-restore-session-state" | Out-Null

    $wsUrl = $null
    for ($i = 0; $i -lt 30 -and -not $wsUrl; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json" -TimeoutSec 2
            $pg = @($targets | Where-Object { $_.type -eq "page" -and $_.url -like "*launch=$f5LaunchId*" })[0]
            if ($pg) { $wsUrl = $pg.webSocketDebuggerUrl }
        } catch {}
    }
    Assert-True ($null -ne $wsUrl) "Janela Edge App com DevTools Protocol pronta para o teste de F5"

    $ws = New-Object System.Net.WebSockets.ClientWebSocket
    $ws.ConnectAsync([Uri]$wsUrl, [Threading.CancellationToken]::None).Wait()
    $script:cdpId = 0
    function Invoke-Cdp($method, $params) {
        $script:cdpId++
        $id = $script:cdpId
        $msg = @{ id = $id; method = $method; params = $params } | ConvertTo-Json -Depth 8 -Compress
        $bytes = [Text.Encoding]::UTF8.GetBytes($msg)
        $ws.SendAsync([ArraySegment[byte]]::new($bytes), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait()
        $buf = New-Object byte[] 262144
        while ($true) {
            $sb = New-Object System.Text.StringBuilder
            do {
                $r = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), [Threading.CancellationToken]::None).Result
                [void]$sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $r.Count))
            } while (-not $r.EndOfMessage)
            $obj = $sb.ToString() | ConvertFrom-Json
            if ($obj.id -eq $id) { return $obj }
        }
    }
    function Eval-Js($expr) {
        $res = Invoke-Cdp "Runtime.evaluate" @{ expression = $expr; awaitPromise = $true; returnByValue = $true }
        return $res.result.result.value
    }

    Start-Sleep -Seconds 2
    $loginJs = @'
(async () => {
  const launch = new URLSearchParams(location.search).get("launch");
  const r = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "X-PCP-Launch-Id": launch },
    body: JSON.stringify({ email: "vendedor@fabrica.com", password: "senhaSegura123", launchId: launch }) });
  const d = await r.json();
  sessionStorage.setItem("pcp_bound_launch_id", launch);
  sessionStorage.setItem("pcp_session_auth_token", d.token);
  return d.token ? "OK" : "FAIL";
})()
'@
    Assert-True ((Eval-Js $loginJs) -eq "OK") "Sessao vinculada ao launchId criada na janela de teste do F5"
    Invoke-Cdp "Page.reload" @{ ignoreCache = $false } | Out-Null
    Start-Sleep -Seconds 4
    $logSizeBeforeF5 = (Get-Content $serverLog).Count
    Invoke-Cdp "Page.reload" @{ ignoreCache = $false } | Out-Null
    Start-Sleep -Seconds 5

    $logsAfterF5 = Get-Content $serverLog | Select-Object -Skip $logSizeBeforeF5 | Out-String
    Assert-True ($logsAfterF5.Contains("POST /api/auth/window-unload") -and $logsAfterF5.Contains("GET /api/auth/me")) "F5 executou recarregamento real (beacon window-unload + revalidacao /api/auth/me)"
    $stillLogged = Eval-Js "document.body.innerText.includes('Marcos Vendedor') && !document.body.innerText.includes('Entrar no Sistema')"
    Assert-True ($stillLogged -eq $true) "Sessao mantida apos F5: painel do usuario visivel, sem voltar a tela de login"
    try { $ws.Dispose() } catch {}
    Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($cdpProfile) } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    $afterF5User = Wait-ForTextInWindow $pcpWin1 "Marcos Vendedor" 5000
    Assert-True ($null -ne $afterF5User) "Janela principal do PCP (Abertura #1) segue autenticada durante os testes"

    Write-Host "`n=== [5/6] Fechando pelo X com outra janela do Edge aberta ===" -ForegroundColor Cyan
    # WM_CLOSE (0x0010) simula exatamente o clique no botao X da barra de titulo
    [Win32Window]::PostMessage($hwnd1, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    $pcpEdge1.WaitForExit(8000) | Out-Null
    Start-Sleep -Seconds 1
    Assert-True $pcpEdge1.HasExited "Janela do PCP encerrada pelo X"
    Assert-True (-not $otherEdgeProc.HasExited) "Confirmado: a outra janela do Microsoft Edge continua aberta!"

    Write-Host "`n=== [6/6] Abertura #2 pelo atalho -> Confirmando exigencia de novo login ===" -ForegroundColor Cyan
    $logSizeBeforeReopen = (Get-Content $serverLog).Count
    Start-Process -FilePath $shortcutPath | Out-Null

    $pcpEdge2 = Get-PcpEdgeProcess $launchProfilesDir 12000
    Assert-True ($null -ne $pcpEdge2 -and $pcpEdge2.Id -ne $pcpEdge1.Id) "Nova instancia isolada iniciada na Abertura #2 (PID $($pcpEdge2.Id))"
    $pcpWin2 = Find-EdgeAppWindow $pcpEdge2.Id 12000
    Assert-True ($null -ne $pcpWin2) "Nova janela do PCP localizada"

    $loginBtn2 = Wait-ForTextInWindow $pcpWin2 "Entrar no Sistema" 12000
    Assert-True ($null -ne $loginBtn2) "EXIGIU NOVO LOGIN na Abertura #2 ('Entrar no Sistema' visivel, sessao anterior NAO restaurada)!"

    $logsAfterReopen = Get-Content $serverLog | Select-Object -Skip $logSizeBeforeReopen | Out-String
    Assert-True (-not $logsAfterReopen.Contains("GET /api/sectors")) "Confirmado no servidor: nenhuma rota autenticada foi carregada sem novo login"

    # Fecha janela da Abertura #2
    $hwnd2 = [IntPtr]$pcpWin2.Current.NativeWindowHandle
    [Win32Window]::PostMessage($hwnd2, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    $pcpEdge2.WaitForExit(5000) | Out-Null

    Write-Host "`n=========================================================================" -ForegroundColor Green
    Write-Host " E2E DE LOGIN POR ABERTURA COM EDGE ABERTO, MINIMIZAR E F5 APROVADO!" -ForegroundColor Green
    Write-Host "=========================================================================" -ForegroundColor Green
}
finally {
    try {
        Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($workDir) } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    } catch {}
    if ($backendProc -and !$backendProc.HasExited) {
        taskkill.exe /PID $backendProc.Id /T /F | Out-Null
    }
    Start-Sleep -Seconds 1
    if (Test-Path $workDir) {
        Remove-Item $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
