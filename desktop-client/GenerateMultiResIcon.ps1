# ==============================================================================
# Gerador de Icone Multirresolucao (.ico + Favicons) - v5 (Arte Real "logo PCP icone")
# PCP Industrial - Labella Sports
#
# - Preserva 100% da arte real oficial "logo PCP icone" (curvas/swooshes, LL
#   inclinado, engrenagem vermelha chanfrada, anel branco e fabrica completa).
# - Nos tamanhos pequenos (16, 24, 30, 32, 36, 48 px): reduz apenas a margem
#   preta morta externa (expandindo o simbolo real para ~84-90% do quadrado),
#   usa reducao progressiva multi-estagio (1024->512->256->128->alvo) + nitidez
#   calibrada (Unsharp Mask) para maxima clareza na barra de tarefas do Windows.
# - Em 256 px: arte completa oficial intacta com transparencia real nos cantos.
# - NAO altera logo-pcp-v2.png (login, cabecalhos e fichas A4).
# ==============================================================================

Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class RealLogoIconProcessor {
    public static Rectangle FindSymbolBounds(Bitmap src) {
        int w = src.Width, h = src.Height;
        int minX = w, minY = h, maxX = 0, maxY = 0;
        var rect = new Rectangle(0, 0, w, h);
        var data = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        int stride = data.Stride;
        byte[] buf = new byte[stride * h];
        Marshal.Copy(data.Scan0, buf, 0, buf.Length);
        src.UnlockBits(data);

        for (int y = 0; y < h; y++) {
            int row = y * stride;
            for (int x = 0; x < w; x++) {
                int i = row + x * 4;
                byte b = buf[i], g = buf[i + 1], r = buf[i + 2], a = buf[i + 3];
                if (a > 20 && (r > 26 || g > 26 || b > 26)) {
                    if (x < minX) minX = x;
                    if (y < minY) minY = y;
                    if (x > maxX) maxX = x;
                    if (y > maxY) maxY = y;
                }
            }
        }
        return Rectangle.FromLTRB(minX, minY, maxX + 1, maxY + 1);
    }

    public static Bitmap ResizeStep(Bitmap src, int targetSize) {
        Bitmap current = (Bitmap)src.Clone();
        // Reducao progressiva em etapas (~metade por vez) evita serrilhado e preserva muito mais nitidez
        while (current.Width > targetSize * 2) {
            int nextSize = Math.Max(targetSize * 2, current.Width / 2);
            Bitmap next = DrawHighQuality(current, nextSize);
            current.Dispose();
            current = next;
        }
        if (current.Width != targetSize || current.Height != targetSize) {
            Bitmap finalBmp = DrawHighQuality(current, targetSize);
            current.Dispose();
            current = finalBmp;
        }
        return current;
    }

    private static Bitmap DrawHighQuality(Bitmap src, int size) {
        var bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp)) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.Clear(Color.Transparent);
            using (var attrs = new ImageAttributes()) {
                attrs.SetWrapMode(WrapMode.TileFlipXY);
                g.DrawImage(src, new Rectangle(0, 0, size, size), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel, attrs);
            }
        }
        return bmp;
    }

    // Constroi versao em 1024x1024 usando a MESMA placa preta arredondada (alpha exato da logo oficial)
    // com o simbolo REAL ampliado internamente para ocupar fillRatio (ex: 0.87) do quadrado
    public static Bitmap BuildExpandedMaster(Bitmap master1024, Rectangle symBounds, double fillRatio) {
        int S = master1024.Width;
        var expanded = new Bitmap(S, S, PixelFormat.Format32bppArgb);

        // 1. Preenche fundo preto solido e desenha o simbolo real ampliado e centralizado
        using (var g = Graphics.FromImage(expanded)) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.Clear(Color.Black);

            double maxDim = Math.Max(symBounds.Width, symBounds.Height);
            double scale = (S * fillRatio) / maxDim;
            double drawW = symBounds.Width * scale;
            double drawH = symBounds.Height * scale;
            double destX = (S - drawW) / 2.0;
            double destY = (S - drawH) / 2.0;

            using (var attrs = new ImageAttributes()) {
                attrs.SetWrapMode(WrapMode.TileFlipXY);
                g.DrawImage(
                    master1024,
                    new RectangleF((float)destX, (float)destY, (float)drawW, (float)drawH),
                    new RectangleF(symBounds.X, symBounds.Y, symBounds.Width, symBounds.Height),
                    GraphicsUnit.Pixel
                );
            }
        }

        // 2. Aplica exatamente o canal Alpha (squircle arredondado oficial) da imagem original!
        var rect = new Rectangle(0, 0, S, S);
        var mData = master1024.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var eData = expanded.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        int len = eData.Stride * S;
        byte[] mBuf = new byte[len];
        byte[] eBuf = new byte[len];
        Marshal.Copy(mData.Scan0, mBuf, 0, len);
        Marshal.Copy(eData.Scan0, eBuf, 0, len);

        for (int i = 3; i < len; i += 4) {
            eBuf[i] = mBuf[i];
            if (mBuf[i] == 0) {
                eBuf[i - 3] = 0; eBuf[i - 2] = 0; eBuf[i - 1] = 0;
            }
        }

        Marshal.Copy(eBuf, 0, eData.Scan0, len);
        master1024.UnlockBits(mData);
        expanded.UnlockBits(eData);
        return expanded;
    }

    // Nitidez calibrada (Unsharp Mask 3x3) + leve boost de contraste nos canais RGB (preservando Alpha intacto)
    public static Bitmap ApplyClaritySharpen(Bitmap src, double amount, double contrastBoost) {
        int w = src.Width, h = src.Height;
        var outBmp = (Bitmap)src.Clone();
        var rect = new Rectangle(0, 0, w, h);
        var sData = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var oData = outBmp.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        int stride = sData.Stride;
        byte[] sBuf = new byte[stride * h];
        byte[] oBuf = new byte[stride * h];
        Marshal.Copy(sData.Scan0, sBuf, 0, sBuf.Length);
        Array.Copy(sBuf, oBuf, sBuf.Length);

        // Kernel Gaussiano 3x3 para blur local
        int[] kw = { 1, 2, 1, 2, 4, 2, 1, 2, 1 };

        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int idx = y * stride + x * 4;
                byte alpha = sBuf[idx + 3];
                if (alpha < 12) continue;

                double sumB = 0, sumG = 0, sumR = 0, wSum = 0;
                int ki = 0;
                for (int dy = -1; dy <= 1; dy++) {
                    int ny = Math.Max(0, Math.Min(h - 1, y + dy));
                    for (int dx = -1; dx <= 1; dx++) {
                        int nx = Math.Max(0, Math.Min(w - 1, x + dx));
                        int nIdx = ny * stride + nx * 4;
                        double wt = kw[ki++] * (sBuf[nIdx + 3] / 255.0);
                        sumB += sBuf[nIdx] * wt;
                        sumG += sBuf[nIdx + 1] * wt;
                        sumR += sBuf[nIdx + 2] * wt;
                        wSum += wt;
                    }
                }
                if (wSum <= 0.001) continue;
                double blurB = sumB / wSum, blurG = sumG / wSum, blurR = sumR / wSum;

                double nb = sBuf[idx]     + amount * (sBuf[idx]     - blurB);
                double ng = sBuf[idx + 1] + amount * (sBuf[idx + 1] - blurG);
                double nr = sBuf[idx + 2] + amount * (sBuf[idx + 2] - blurR);

                // Leve reforco de contraste sem estourar pretos
                if (contrastBoost > 1.0) {
                    nb = (nb - 18.0) * contrastBoost + 18.0;
                    ng = (ng - 18.0) * contrastBoost + 18.0;
                    nr = (nr - 18.0) * contrastBoost + 18.0;
                }

                oBuf[idx]     = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(nb)));
                oBuf[idx + 1] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(ng)));
                oBuf[idx + 2] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(nr)));
                oBuf[idx + 3] = alpha;
            }
        }

        Marshal.Copy(oBuf, 0, oData.Scan0, oBuf.Length);
        src.UnlockBits(sData);
        outBmp.UnlockBits(oData);
        return outBmp;
    }

    public static Bitmap CreateCrispRealLogo(Bitmap master1024, Rectangle symBounds, int targetSize, double fillRatio, double sharpenAmount, double contrastBoost) {
        if (fillRatio <= 0.0) {
            return ResizeStep(master1024, targetSize);
        }
        using (var expanded = BuildExpandedMaster(master1024, symBounds, fillRatio))
        using (var resized = ResizeStep(expanded, targetSize)) {
            if (sharpenAmount > 0.0 || contrastBoost > 1.0) {
                return ApplyClaritySharpen(resized, sharpenAmount, contrastBoost);
            }
            return (Bitmap)resized.Clone();
        }
    }
}
"@ -ReferencedAssemblies System.Drawing

$root = "C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO"

$masterPath = "$root\desktop-client\logo-pcp-icone-master.png"
if (-not (Test-Path $masterPath)) {
    $masterPath = "$root\desktop-client\icon-base-anexado.png"
}

Write-Host "Carregando arte oficial 'logo PCP icone': $masterPath"
$srcBytes = [System.IO.File]::ReadAllBytes($masterPath)
$srcMs = New-Object System.IO.MemoryStream(,$srcBytes)
$masterImg = [System.Drawing.Bitmap]::FromStream($srcMs)
$symBounds = [RealLogoIconProcessor]::FindSymbolBounds($masterImg)
Write-Host ("Master: {0}x{1} | SymbolBBox: ({2},{3}) {4}x{5} ({6:P1} W x {7:P1} H)" -f `
    $masterImg.Width, $masterImg.Height, $symBounds.X, $symBounds.Y, $symBounds.Width, $symBounds.Height, `
    ($symBounds.Width / [double]$masterImg.Width), ($symBounds.Height / [double]$masterImg.Height))

function Convert-BitmapToPngBytes {
    param([System.Drawing.Bitmap]$Bitmap)
    $ms = New-Object System.IO.MemoryStream
    $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose()
    return $bytes
}

function Build-IcoBytes {
    param([hashtable[]]$Frames)
    $icoMs = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($icoMs)

    $bw.Write([UInt16]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]$Frames.Count)

    $offset = 6 + ($Frames.Count * 16)
    foreach ($frame in $Frames) {
        [int]$sz = $frame.Size
        [byte[]]$data = $frame.Data
        $w = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
        $h = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
        $bw.Write($w)
        $bw.Write($h)
        $bw.Write([byte]0)
        $bw.Write([byte]0)
        $bw.Write([UInt16]1)
        $bw.Write([UInt16]32)
        $bw.Write([UInt32]$data.Length)
        $bw.Write([UInt32]$offset)
        $offset += $data.Length
    }
    foreach ($frame in $Frames) {
        $bw.Write([byte[]]$frame.Data)
    }
    $bw.Flush()
    $icoBytes = $icoMs.ToArray()
    $bw.Close()
    $icoMs.Dispose()
    return $icoBytes
}

function Write-BytesToPaths {
    param([byte[]]$Bytes, [string[]]$Paths, [string]$Label)
    foreach ($dest in $Paths) {
        $parent = Split-Path -Parent $dest
        if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
        [System.IO.File]::WriteAllBytes($dest, $Bytes)
        Write-Host "$Label -> $dest ($([math]::Round($Bytes.Length / 1024, 2)) KB)"
    }
}

# Gerar as 7 resolucoes exatas solicitadas: 16, 24, 30, 32, 36, 48 (arte real expandida + nitidez calibrada) e 256 (arte real intacta)
$bmp16  = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 16,  0.90, 0.85, 1.12)
$bmp24  = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 24,  0.88, 0.72, 1.10)
$bmp30  = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 30,  0.87, 0.62, 1.08)
$bmp32  = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 32,  0.87, 0.58, 1.08)
$bmp36  = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 36,  0.86, 0.50, 1.06)
$bmp48  = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 48,  0.84, 0.40, 1.05)
$bmp256 = [RealLogoIconProcessor]::CreateCrispRealLogo($masterImg, $symBounds, 256, 0.00, 0.00, 1.00)

$png16  = Convert-BitmapToPngBytes $bmp16
$png24  = Convert-BitmapToPngBytes $bmp24
$png30  = Convert-BitmapToPngBytes $bmp30
$png32  = Convert-BitmapToPngBytes $bmp32
$png36  = Convert-BitmapToPngBytes $bmp36
$png48  = Convert-BitmapToPngBytes $bmp48
$png256 = Convert-BitmapToPngBytes $bmp256

# Favicons PNG versionados (v5 + compat v4/v3)
foreach ($entry in @(
    @{ Sz = 16; Bytes = $png16 },
    @{ Sz = 24; Bytes = $png24 },
    @{ Sz = 30; Bytes = $png30 },
    @{ Sz = 32; Bytes = $png32 },
    @{ Sz = 36; Bytes = $png36 },
    @{ Sz = 48; Bytes = $png48 }
)) {
    $sz = $entry.Sz
    Write-BytesToPaths -Bytes $entry.Bytes -Label "Favicon ${sz}x${sz} v5" -Paths @(
        "$root\frontend\public\favicon-${sz}x${sz}-v5.png",
        "$root\backend\public\favicon-${sz}x${sz}-v5.png",
        "$root\frontend\public\favicon-${sz}x${sz}-v4.png",
        "$root\backend\public\favicon-${sz}x${sz}-v4.png"
    )
}

# ICO Desktop Multirresolucao (EXATAMENTE 16, 24, 30, 32, 36, 48, 256 px com transparencia 32bpp)
$desktopFrames = @(
    @{ Size = 16;  Data = $png16  },
    @{ Size = 24;  Data = $png24  },
    @{ Size = 30;  Data = $png30  },
    @{ Size = 32;  Data = $png32  },
    @{ Size = 36;  Data = $png36  },
    @{ Size = 48;  Data = $png48  },
    @{ Size = 256; Data = $png256 }
)
$desktopIcoBytes = Build-IcoBytes -Frames $desktopFrames

Write-BytesToPaths -Bytes $desktopIcoBytes -Label "ICO Desktop v5 (16/24/30/32/36/48/256)" -Paths @(
    "$root\desktop-client\app.ico",
    "$root\dist-installer\app.ico",
    "$root\frontend\public\app.ico",
    "$root\backend\public\app.ico"
)

# ICO Web (16, 24, 30, 32, 36, 48 px)
$webFaviconFrames = @(
    @{ Size = 16; Data = $png16 },
    @{ Size = 24; Data = $png24 },
    @{ Size = 30; Data = $png30 },
    @{ Size = 32; Data = $png32 },
    @{ Size = 36; Data = $png36 },
    @{ Size = 48; Data = $png48 }
)
$webFaviconBytes = Build-IcoBytes -Frames $webFaviconFrames

Write-BytesToPaths -Bytes $webFaviconBytes -Label "Favicon Web ICO v5" -Paths @(
    "$root\frontend\public\favicon-v5.ico",
    "$root\frontend\public\favicon-v4.ico",
    "$root\frontend\public\favicon-v3.ico",
    "$root\frontend\public\favicon-v2.ico",
    "$root\frontend\public\favicon.ico",
    "$root\backend\public\favicon-v5.ico",
    "$root\backend\public\favicon-v4.ico",
    "$root\backend\public\favicon-v3.ico",
    "$root\backend\public\favicon-v2.ico",
    "$root\backend\public\favicon.ico"
)

# Folha comparativa completa (Barra Escura, Barra Clara e Barra Vermelha igual a do usuario!)
$previewOut = "C:\Users\label\.gemini\antigravity\brain\8dcc1a9a-3fa9-4dbb-a77d-69c8457de590\scratch\icon-comparison-v5-real-logo.png"
$sheet = New-Object System.Drawing.Bitmap(1040, 740, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$sg = [System.Drawing.Graphics]::FromImage($sheet)
$sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$sg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
$sg.Clear([System.Drawing.Color]::FromArgb(255, 22, 26, 34))

$fTitle = New-Object System.Drawing.Font("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)
$fSub   = New-Object System.Drawing.Font("Segoe UI", 8.5, [System.Drawing.FontStyle]::Regular)
$wBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$dBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 25, 32, 46))
$bDark  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 24, 24, 24))
$bRedBg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 118, 13, 24))
$bLight = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 238, 240, 244))

$sg.FillRectangle($bDark,  12, 34, 745, 210)
$sg.FillRectangle($bRedBg, 12, 274, 745, 210)
$sg.FillRectangle($bLight, 12, 514, 745, 210)
$sg.FillRectangle($bDark,  770, 34, 258, 690)

$sg.DrawString("BARRA ESCURA (#181818) — LOGO REAL v5: 16 / 24 / 30 / 32 / 36 / 48 px (1:1 em cima | 3x embaixo)", $fTitle, $wBrush, 14, 12)
$sg.DrawString("BARRA VERMELHA (#760D18 — igual sua barra) — LOGO REAL v5: 16 / 24 / 30 / 32 / 36 / 48 px", $fTitle, $wBrush, 14, 252)
$sg.DrawString("BARRA CLARA (#EEF0F4) — LOGO REAL v5: 16 / 24 / 30 / 32 / 36 / 48 px", $fTitle, $wBrush, 14, 492)
$sg.DrawString("256x256 OFICIAL (Arte Real)", $fTitle, $wBrush, 780, 12)

$items = @(
    @{ Bmp = $bmp16; Sz = 16; X = 26  },
    @{ Bmp = $bmp24; Sz = 24; X = 104 },
    @{ Bmp = $bmp30; Sz = 30; X = 198 },
    @{ Bmp = $bmp32; Sz = 32; X = 310 },
    @{ Bmp = $bmp36; Sz = 36; X = 428 },
    @{ Bmp = $bmp48; Sz = 48; X = 562 }
)

foreach ($row in @(
    @{ Y = 44;  TextBrush = $wBrush },
    @{ Y = 284; TextBrush = $wBrush },
    @{ Y = 524; TextBrush = $dBrush }
)) {
    $ry = $row.Y; $tb = $row.TextBrush
    foreach ($it in $items) {
        $sz = $it.Sz; $x = $it.X
        $sg.DrawString("${sz}px", $fSub, $tb, $x, $ry)
        $sg.DrawImage($it.Bmp, $x, $ry + 20 + [int]((48 - $sz) / 2), $sz, $sz)
        $z = [Math]::Min($sz * 3, 126)
        $sg.DrawImage($it.Bmp, $x, $ry + 74 + [int]((126 - $z) / 2), $z, $z)
    }
}

$sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$sg.DrawImage($bmp256, 771, 46, 256, 256)
$sg.FillRectangle($bRedBg, 771, 316, 256, 200)
$sg.DrawImage($bmp256, 819, 336, 160, 160)
$sg.FillRectangle($bLight, 771, 526, 256, 198)
$sg.DrawImage($bmp256, 819, 544, 160, 160)

$sheet.Save($previewOut, [System.Drawing.Imaging.ImageFormat]::Png)
$sg.Dispose(); $sheet.Dispose()
$fTitle.Dispose(); $fSub.Dispose(); $wBrush.Dispose(); $dBrush.Dispose(); $bDark.Dispose(); $bRedBg.Dispose(); $bLight.Dispose()

foreach ($b in @($bmp16,$bmp24,$bmp30,$bmp32,$bmp36,$bmp48,$bmp256,$masterImg)) { $b.Dispose() }
$srcMs.Dispose()
Write-Host "OK! Folha comparativa v5 salva em: $previewOut"
