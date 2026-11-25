Add-Type -AssemblyName System.Drawing

$bitmap = New-Object System.Drawing.Bitmap(64, 64)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

# Background circle
$bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(15, 23, 42)) # Slate 900
$graphics.FillEllipse($bgBrush, 2, 2, 60, 60)

# Border ring
$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(14, 165, 233), 3) # Sky 500
$graphics.DrawEllipse($pen, 2, 2, 60, 60)

# Factory roof / industrial symbol
$accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(56, 189, 248))
# Draw factory base
$graphics.FillRectangle($accentBrush, 14, 32, 36, 16)
# Draw saws / chimneys
$graphics.FillPolygon($accentBrush, @(
    [System.Drawing.Point]::new(14, 32),
    [System.Drawing.Point]::new(23, 20),
    [System.Drawing.Point]::new(23, 32)
))
$graphics.FillPolygon($accentBrush, @(
    [System.Drawing.Point]::new(26, 32),
    [System.Drawing.Point]::new(35, 20),
    [System.Drawing.Point]::new(35, 32)
))
$graphics.FillPolygon($accentBrush, @(
    [System.Drawing.Point]::new(38, 32),
    [System.Drawing.Point]::new(47, 20),
    [System.Drawing.Point]::new(47, 32)
))

# Save ICO
$hIcon = $bitmap.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($hIcon)

$dest1 = "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\desktop-client\app.ico"
$dest2 = "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\dist-installer\app.ico"

$fileStream1 = [System.IO.File]::OpenWrite($dest1)
$icon.Save($fileStream1)
$fileStream1.Close()

$fileStream2 = [System.IO.File]::OpenWrite($dest2)
$icon.Save($fileStream2)
$fileStream2.Close()

Write-Host "app.ico generated successfully at $dest1 and $dest2"
