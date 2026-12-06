param(
  [string]$StageDir = "D:\Multi3-takeover-706bd7d\release-candidates\multi-3.0-desktop-staging",
  [string]$Output = "D:\Multi3-takeover-706bd7d\release-candidates\Multi-3.0-Setup-3.0.0-internal.msi"
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path (Join-Path $StageDir "runtime\electron\electron.exe"))) { throw "StageDir is missing runtime\electron\electron.exe: $StageDir" }
if (-not (Test-Path (Join-Path $StageDir "desktop-shell\main.js"))) { throw "StageDir is missing desktop-shell\main.js: $StageDir" }
$wxs = Join-Path $PSScriptRoot "Product.wxs"
& wix build $wxs -d StageDir="$StageDir" -o $Output
if ($LASTEXITCODE -ne 0) { throw "wix build failed: $LASTEXITCODE" }
Get-FileHash $Output -Algorithm SHA256 | Select-Object Hash,Path
