# Packs Appano for the Microsoft Store. The store signs the package, so it is not signed here.
#   MSIX_NAME, MSIX_PUBLISHER and MSIX_DISPLAY are the three values Partner Center shows under Product identity.
#   pwsh tools/msix.ps1 <Appano.exe> [folder]
param([Parameter(Mandatory)] [string]$Exe, [string]$Out = 'src-tauri/target/msix')
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
foreach ($k in 'MSIX_NAME', 'MSIX_PUBLISHER', 'MSIX_DISPLAY') { if (-not [Environment]::GetEnvironmentVariable($k)) { throw "$k is missing" } }
$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" | Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1 | ForEach-Object { $_.DirectoryName }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
New-Item $Out -ItemType Directory -Force | Out-Null
$Out = (Resolve-Path $Out).Path
$in = "$Out\in"; $art = "$Out\art"
New-Item "$in\Assets", $art -ItemType Directory -Force | Out-Null
Copy-Item $Exe "$in\Appano.exe" -Force
npx tauri icon src-tauri/icons/appano.svg -o $art
Add-Type -AssemblyName System.Drawing
$big = [System.Drawing.Image]::FromFile("$art\icon.png")
# The sign in the middle of a clear picture, `part` of its height.
function Save-Sign([int]$w, [int]$h, [double]$part, [string]$name) {
  $p = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($p)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.SmoothingMode = 'HighQuality'
  $s = [Math]::Round($h * $part)
  $g.DrawImage($big, [Math]::Floor(($w - $s) / 2), [Math]::Floor(($h - $s) / 2), $s, $s)
  $g.Dispose(); $p.Save("$in\Assets\$name.png"); $p.Dispose()
}
foreach ($k in 100, 125, 150, 200, 400) {
  $x = $k / 100
  Save-Sign ([Math]::Round(50 * $x)) ([Math]::Round(50 * $x)) 1 "StoreLogo.scale-$k"
  Save-Sign ([Math]::Round(44 * $x)) ([Math]::Round(44 * $x)) 1 "Square44x44Logo.scale-$k"
  Save-Sign ([Math]::Round(71 * $x)) ([Math]::Round(71 * $x)) .66 "Square71x71Logo.scale-$k"
  Save-Sign ([Math]::Round(150 * $x)) ([Math]::Round(150 * $x)) .55 "Square150x150Logo.scale-$k"
  Save-Sign ([Math]::Round(310 * $x)) ([Math]::Round(310 * $x)) .5 "Square310x310Logo.scale-$k"
  Save-Sign ([Math]::Round(310 * $x)) ([Math]::Round(150 * $x)) .55 "Wide310x150Logo.scale-$k"
}
foreach ($s in 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256) {
  Save-Sign $s $s 1 "Square44x44Logo.targetsize-$s"
  Copy-Item "$in\Assets\Square44x44Logo.targetsize-$s.png" "$in\Assets\Square44x44Logo.targetsize-${s}_altform-unplated.png"
  Copy-Item "$in\Assets\Square44x44Logo.targetsize-$s.png" "$in\Assets\Square44x44Logo.targetsize-${s}_altform-lightunplated.png"
}
$big.Dispose()
$m = Get-Content src-tauri/store/windows.xml -Raw
$say = { param($t) [System.Security.SecurityElement]::Escape($t) }
$m = $m.Replace('{name}', (& $say $env:MSIX_NAME)).Replace('{publisher}', (& $say $env:MSIX_PUBLISHER)).Replace('{display}', (& $say $env:MSIX_DISPLAY)).Replace('{version}', $version)
[IO.File]::WriteAllText("$in\AppxManifest.xml", $m)
& "$sdk\makepri.exe" createconfig /cf "$Out\pri.xml" /dq en-US /pv 10.0.0 /o | Out-Null
& "$sdk\makepri.exe" new /pr $in /cf "$Out\pri.xml" /mn "$in\AppxManifest.xml" /of "$in\resources.pri" /o | Out-Null
$pack = "$Out\Appano-$version-store.msix"
& "$sdk\makeappx.exe" pack /d $in /p $pack /o | Select-Object -Last 2
Get-FileHash $pack -Algorithm SHA256 | Format-List
