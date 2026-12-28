# 生成 Kokomi 安卓各密度图标（由 web/public/art/app-icon/icon-maskable-512.png 缩放）。
# 用 Windows PowerShell 5.1（System.Drawing）运行；输出到 bin/mobile/assets/android/mipmap-*。
param()
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$scriptsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$mobile = Split-Path -Parent $scriptsDir
$bin = Split-Path -Parent $mobile
$src = Join-Path $bin 'web\public\art\app-icon\icon-maskable-512.png'
$outRoot = Join-Path $mobile 'assets\android'
if (-not (Test-Path -LiteralPath $src)) { throw "missing icon source: $src" }

$densities = @(
  @{ dir = 'mdpi'; icon = 48; fg = 108 },
  @{ dir = 'hdpi'; icon = 72; fg = 162 },
  @{ dir = 'xhdpi'; icon = 96; fg = 216 },
  @{ dir = 'xxhdpi'; icon = 144; fg = 324 },
  @{ dir = 'xxxhdpi'; icon = 192; fg = 432 }
)

function Save-Scaled([string]$srcPath, [string]$destPath, [int]$size, [string]$shape) {
  $img = [System.Drawing.Image]::FromFile($srcPath)
  try {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.Clear([System.Drawing.Color]::Transparent)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
      if ($shape -ne 'full') {
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        if ($shape -eq 'circle') {
          $path.AddEllipse([single]0, [single]0, [single]$size, [single]$size)
        } else {
          $r = [single]($size * 0.22)
          $d = [single]($r * 2)
          $path.AddArc([single]0, [single]0, $d, $d, [single]180, [single]90)
          $path.AddArc([single]($size - $d), [single]0, $d, $d, [single]270, [single]90)
          $path.AddArc([single]($size - $d), [single]($size - $d), $d, $d, [single]0, [single]90)
          $path.AddArc([single]0, [single]($size - $d), $d, $d, [single]90, [single]90)
          $path.CloseFigure()
        }
        $g.SetClip($path)
      }
      $g.DrawImage($img, 0, 0, $size, $size)
    } finally { $g.Dispose() }
    $dir = Split-Path -Parent $destPath
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $bmp.Save($destPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
  } finally { $img.Dispose() }
}

foreach ($d in $densities) {
  $dir = Join-Path $outRoot ('mipmap-' + $d.dir)
  Save-Scaled $src (Join-Path $dir 'ic_launcher.png') $d.icon 'rounded'
  Save-Scaled $src (Join-Path $dir 'ic_launcher_round.png') $d.icon 'circle'
  Save-Scaled $src (Join-Path $dir 'ic_launcher_foreground.png') $d.fg 'full'
  Write-Output ("mipmap-{0}: launcher={1} fg={2}" -f $d.dir, $d.icon, $d.fg)
}
Write-Output ("icons written to " + $outRoot)
