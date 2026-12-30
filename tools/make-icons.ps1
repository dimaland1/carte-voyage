# Génère icons/icon-192.png et icon-512.png (icône de l'application, PWA).
# Usage : pwsh -File tools/make-icons.ps1  (depuis le dossier carte-voyage)
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root "icons"
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }

foreach ($size in 192, 512) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $s = $size / 512.0
  $g.Clear([System.Drawing.Color]::FromArgb(15, 23, 42))
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(247, 243, 232)), ([single](18 * $s))
  $g.DrawEllipse($pen, [single](512*0.16*$s), [single](512*0.16*$s), [single](512*0.68*$s), [single](512*0.68*$s))
  $pen2 = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(148, 163, 184)), ([single](8 * $s))
  $g.DrawEllipse($pen2, [single](512*0.30*$s), [single](512*0.16*$s), [single](512*0.40*$s), [single](512*0.68*$s))
  $g.DrawLine($pen2, [single](512*0.18*$s), [single](512*0.34*$s), [single](512*0.82*$s), [single](512*0.34*$s))
  $g.DrawLine($pen2, [single](512*0.18*$s), [single](512*0.66*$s), [single](512*0.82*$s), [single](512*0.66*$s))
  $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(236, 72, 153))
  $pts = @(
    (New-Object System.Drawing.PointF ([single](256*$s)), ([single](400*$s))),
    (New-Object System.Drawing.PointF ([single](176*$s)), ([single](262*$s))),
    (New-Object System.Drawing.PointF ([single](336*$s)), ([single](262*$s)))
  )
  $g.FillPolygon($brush, $pts)
  $g.FillEllipse($brush, [single](176*$s), [single](162*$s), [single](160*$s), [single](160*$s))
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
  $g.FillEllipse($white, [single](222*$s), [single](208*$s), [single](68*$s), [single](68*$s))
  $g.Dispose()
  $out = Join-Path $dir "icon-$size.png"
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "ok $out"
}
