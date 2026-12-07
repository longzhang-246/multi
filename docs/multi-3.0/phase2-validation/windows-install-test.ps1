param(
  [switch]$Execute,
  [string]$Msi = 'E:\codex\multi-3.0-release\dist-3.0.0\Multi-3.0.0-win-x64.msi',
  [string]$ExpectedSha256 = '26ef71556a3d7981f028bc768a6a207bd8832134187ef4fe075cb40be1a6ba29'
)
$ErrorActionPreference = 'Stop'
if (-not $Execute) {
  Write-Output 'DRY_RUN: use -Execute only inside an isolated Windows user/VM.'
  Write-Output "MSI=$Msi"
  Write-Output "ExpectedSha256=$ExpectedSha256"
  exit 0
}
if ($env:M3_ISOLATED_WINDOWS -ne 'YES') {
  throw 'Refusing to install: set M3_ISOLATED_WINDOWS=YES only in an isolated user/VM.'
}
if (-not (Test-Path -LiteralPath $Msi)) { throw 'MSI missing' }
$actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Msi).Hash.ToLowerInvariant()
if ($actual -ne $ExpectedSha256) { throw "MSI hash mismatch: $actual" }
$installLog = Join-Path $env:TEMP 'multi3-install.log'
$uninstallLog = Join-Path $env:TEMP 'multi3-uninstall.log'
$install = Start-Process msiexec.exe -ArgumentList @('/i', ('"'+$Msi+'"'), '/qn', '/l*v', ('"'+$installLog+'"')) -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "MSI install failed: $($install.ExitCode) log=$installLog" }
$app = Join-Path $env:LOCALAPPDATA 'Programs\Multi-AI Studio\resources\app'
if (-not (Test-Path $app)) { throw 'Installed app directory missing' }
$version = (Get-Content (Join-Path $app 'package.json') -Raw | ConvertFrom-Json).version
if ($version -ne '3.0.0') { throw "Unexpected installed version: $version" }
Write-Output "INSTALL_OK version=$version"
& (Join-Path $app 'runtime\node\node.exe') --version
$uninstall = Start-Process msiexec.exe -ArgumentList @('/x', ('"'+$Msi+'"'), '/qn', '/l*v', ('"'+$uninstallLog+'"')) -Wait -PassThru
if ($uninstall.ExitCode -ne 0) { throw "MSI uninstall failed: $($uninstall.ExitCode) log=$uninstallLog" }
if (Test-Path $app) { throw 'Uninstall left app directory' }
Write-Output 'UNINSTALL_OK'
