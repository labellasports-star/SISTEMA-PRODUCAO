& 'C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\dist-installer\Instalador-PCP-Labella-Sports.exe' --silent
Start-Sleep -Seconds 2

$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'PCP Industrial - Labella Sports.lnk'
$startMenuLnk = Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs\PCP Industrial - Labella Sports.lnk'
$installDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'LabellaSports\PCPIndustrial'
$installedIco = Join-Path $installDir 'app.ico'
$installedExe = Join-Path $installDir 'PCP-Industrial-Labella.exe'

Write-Host "--- Verificacao de Arquivos Instalados ---"
Get-Item $installedExe, $installedIco | Select-Object FullName, Length, LastWriteTime

Write-Host "--- Verificacao de Atalhos ---"
$sh = New-Object -ComObject WScript.Shell
if (Test-Path $desktopLnk) {
    $scDesktop = $sh.CreateShortcut($desktopLnk)
    Write-Host "Atalho Desktop: $desktopLnk"
    Write-Host "  Target: $($scDesktop.TargetPath)"
    Write-Host "  IconLocation: $($scDesktop.IconLocation)"
} else {
    Write-Warning "Atalho Desktop nao encontrado"
}

if (Test-Path $startMenuLnk) {
    $scStart = $sh.CreateShortcut($startMenuLnk)
    Write-Host "Atalho Menu Iniciar: $startMenuLnk"
    Write-Host "  Target: $($scStart.TargetPath)"
    Write-Host "  IconLocation: $($scStart.IconLocation)"
} else {
    Write-Warning "Atalho Menu Iniciar nao encontrado"
}

Write-Host "--- Verificacao no Registro do Windows ---"
Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\LabellaSportsPCPIndustrial' | Select-Object DisplayName, DisplayVersion, Publisher, DisplayIcon, InstallLocation
