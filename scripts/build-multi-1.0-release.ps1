param(
  [string]$Stage = 'E:\codex\multi-1.0-release\stage',
  [string]$Output = 'E:\codex\multi-1.0-release\dist',
  [string]$GitRoot = 'C:\Program Files\Git'
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$stageRoot = [IO.Path]::GetFullPath($Stage)
$outRoot = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $stageRoot) { throw "Staging directory already exists: $stageRoot" }
if (Test-Path -LiteralPath $outRoot) { throw "Output directory already exists: $outRoot" }
New-Item -ItemType Directory -Path $stageRoot,$outRoot -Force | Out-Null
$electron = Split-Path (node -p "require('electron')")
$nodeRoot = Split-Path (Get-Command node.exe).Source
$payload = Join-Path $stageRoot 'payload'
$application = Join-Path $payload 'resources/app'
New-Item -ItemType Directory -Path $payload,$application -Force | Out-Null

function Copy-Tree([string]$Source,[string]$Target) {
  & robocopy $Source $Target /E /XJ /R:3 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copy failed: $Source ($LASTEXITCODE)" }
}
Copy-Tree $electron $payload
Rename-Item -LiteralPath (Join-Path $payload 'electron.exe') -NewName 'Multi-AI Studio.exe'
$defaultApp = Join-Path $payload 'resources/default_app.asar'
if (Test-Path -LiteralPath $defaultApp) { Remove-Item -LiteralPath $defaultApp -Force }
Copy-Item -LiteralPath (Join-Path $repo 'package.json') -Destination $application
Copy-Item -LiteralPath (Join-Path $repo 'package-lock.json') -Destination $application
foreach ($folder in @('desktop','dashboard','dist/src','config')) {
  Copy-Tree (Join-Path $repo $folder) (Join-Path $application $folder)
}
$tools = Join-Path $application 'tools'
New-Item -ItemType Directory -Path $tools -Force | Out-Null
foreach ($name in @('ConPtyHost.exe','JobKeeper.exe','SuspendedLauncher.exe')) {
  $source = Join-Path $repo "tools/$name"
  if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $tools }
}
foreach ($name in @('@xterm/addon-fit','@xterm/xterm','node-pty','node-addon-api','ws')) {
  $source = Join-Path $repo "node_modules/$name"
  if (Test-Path -LiteralPath $source) { Copy-Tree $source (Join-Path $application "node_modules/$name") }
}
$nodeTarget = Join-Path $application 'runtime/node'
$gitTarget = Join-Path $application 'runtime/git'
New-Item -ItemType Directory -Path $nodeTarget,$gitTarget -Force | Out-Null
foreach ($name in @('node.exe','LICENSE','npm.cmd','npx.cmd')) {
  $source = Join-Path $nodeRoot $name
  if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $nodeTarget }
}
$npm = Join-Path $nodeRoot 'node_modules/npm'
if (Test-Path -LiteralPath $npm) { Copy-Tree $npm (Join-Path $nodeTarget 'node_modules/npm') }
foreach ($folder in @('cmd','bin','etc','usr','ucrt64','mingw64','mingw32')) {
  $source = Join-Path $GitRoot $folder
  if (Test-Path -LiteralPath $source) { Copy-Tree $source (Join-Path $gitTarget $folder) }
}
$gitLicense = Join-Path $GitRoot 'LICENSE.txt'
if (Test-Path -LiteralPath $gitLicense) { Copy-Item -LiteralPath $gitLicense -Destination $gitTarget }

# A small, explicit release marker. Detailed manifest is generated after hashing.
$head = (git -C $repo rev-parse HEAD).Trim()
$version = (& node -p "require('$($repo.Replace('\','/'))/package.json').version").Trim()
$commitFile = Join-Path $application 'release-build.json'
@{ version = $version; gitCommit = $head; builtAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $commitFile -Encoding utf8

$previousPath = $env:Path
try {
  $env:Path = "$gitTarget\cmd;$nodeTarget;$env:SystemRoot\System32;$env:SystemRoot"
  & "$gitTarget\cmd\git.exe" --version
  if ($LASTEXITCODE -ne 0) { throw 'Bundled Git failed' }
  & "$nodeTarget\node.exe" --version
  if ($LASTEXITCODE -ne 0) { throw 'Bundled Node failed' }
} finally { $env:Path = $previousPath }

$wxs = Join-Path $stageRoot 'release.wxs'
node (Join-Path $PSScriptRoot 'windows-msi-layout.js') $payload $version $wxs
if ($LASTEXITCODE -ne 0) { throw 'Installer layout generation failed' }
$installer = Join-Path $outRoot "Multi-AI-Studio-$version-win-x64.msi"
& wix build -arch x64 -o $installer $wxs
if ($LASTEXITCODE -ne 0) { throw 'WiX build failed' }
$installerHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash.ToLowerInvariant()
"$installerHash  $([IO.Path]::GetFileName($installer))" | Set-Content -Encoding ascii -LiteralPath "$installer.sha256"
$result = [ordered]@{
  version = $version
  gitCommit = $head
  builtAt = (Get-Date).ToUniversalTime().ToString('o')
  installer = $installer
  installerSha256 = $installerHash
  bytes = (Get-Item -LiteralPath $installer).Length
  signature = (Get-AuthenticodeSignature -LiteralPath $installer).Status.ToString()
}
$result | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $outRoot 'build-result.json') -Encoding utf8
$result | ConvertTo-Json -Depth 4
