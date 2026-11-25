# ==============================================================================
# Gerador de Ícone Multi-Resolução (.ico) - PCP Industrial Labella Sports
# Gera ícone com 7 resoluções: 16x16, 24x24, 32x32, 48x48, 64x64, 128x128, 256x256
# ==============================================================================

Add-Type -AssemblyName System.Drawing

$sourcePath = "C:\Users\label\.gemini\antigravity\brain\8dcc1a9a-3fa9-4dbb-a77d-69c8457de590\.user_uploaded\media_1795543932866_67c7a3b9.png"
if (-not (Test-Path $sourcePath)) {
    $sourcePath = "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\desktop-client\logo-pcp.png"
}

Write-Host "Carregando imagem de alta resolucao de: $sourcePath"
$sourceImg = [System.Drawing.Bitmap]::FromFile($sourcePath)

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$pngFrames = @()

foreach ($sz in $sizes) {
    Write-Host "Processando frame $sz x $sz com anti-aliasing bicubico..."
    $resized = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($resized)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($sourceImg, 0, 0, $sz, $sz)
    $g.Dispose()

    $ms = New-Object System.IO.MemoryStream
    $resized.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngFrames += ,@($sz, $ms.ToArray())
    $resized.Dispose()
    $ms.Dispose()
}
$sourceImg.Dispose()

# Monta o arquivo binário .ico
$icoMs = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($icoMs)

# Cabeçalho ICO (6 bytes)
$bw.Write([UInt16]0)                  # idReserved
$bw.Write([UInt16]1)                  # idType: 1 = Icon
$bw.Write([UInt16]$pngFrames.Count)   # idCount: número de frames

$offset = 6 + ($pngFrames.Count * 16)

# Diretório de cada frame (16 bytes cada)
foreach ($frame in $pngFrames) {
    $sz = $frame[0]
    $data = $frame[1]
    
    $w = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $h = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    
    $bw.Write($w)                    # bWidth (0 para 256)
    $bw.Write($h)                    # bHeight (0 para 256)
    $bw.Write([byte]0)               # bColorCount (0 para >=8bpp)
    $bw.Write([byte]0)               # bReserved
    $bw.Write([UInt16]1)             # wPlanes
    $bw.Write([UInt16]32)            # wBitCount (32-bit com canal Alpha)
    $bw.Write([UInt32]$data.Length)  # dwBytesInRes
    $bw.Write([UInt32]$offset)       # dwImageOffset
    
    $offset += $data.Length
}

# Dados dos frames PNG
foreach ($frame in $pngFrames) {
    $bw.Write($frame[1])
}

$bw.Flush()
$icoBytes = $icoMs.ToArray()
$bw.Close()
$icoMs.Dispose()

$destinations = @(
    "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\desktop-client\app.ico",
    "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\dist-installer\app.ico",
    "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\frontend\public\favicon.ico",
    "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\frontend\public\app.ico",
    "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\backend\public\app.ico",
    "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\backend\public\favicon.ico"
)

foreach ($dest in $destinations) {
    $parent = Split-Path -Parent $dest
    if (-not (Test-Path $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    [System.IO.File]::WriteAllBytes($dest, $icoBytes)
    Write-Host "✔ Icone salvo em: $dest ($( [math]::Round($icoBytes.Length / 1024, 2) ) KB)"
}

Write-Host "================================================================================"
Write-Host "✔ ICO Multi-resolucao (16, 24, 32, 48, 64, 128, 256) gerado com 100% de sucesso!"
Write-Host "================================================================================"
