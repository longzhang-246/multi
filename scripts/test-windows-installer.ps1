param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$Isolation,
  [string]$PreviousInstaller
)
$ErrorActionPreference = 'Stop'
$folder = [IO.Path]::GetFullPath($Isolation)
if ($folder -notmatch 'release01' -or (Test-Path -LiteralPath $folder)) {
  throw 'Use a fresh release01 isolation directory.'
}
$msi = (Resolve-Path -LiteralPath $Installer).Path
$existing = Get-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*','HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*' -ErrorAction SilentlyContinue |
  Where-Object DisplayName -eq 'Multi-AI Studio'
if ($existing) { throw 'Existing Multi-AI Studio installation found. Use a clean test account.' }
$bin = Join-Path $folder 'program'
$profile = Join-Path $folder 'profile'
$evidence = Join-Path $folder 'evidence'
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
$exe = Join-Path $bin 'Multi-AI Studio.exe'
$node = (Get-Command node.exe).Source
$records = [ordered]@{ status = 'PARTIAL'; platform = (Get-CimInstance Win32_OperatingSystem).Caption; steps = [Collections.Generic.List[object]]::new() }
$installed = $false
$cleanupPackage = $msi

function Invoke-Msi([string]$Operation, [string]$Name, [string]$Package = $msi) {
  $log = Join-Path $evidence "$Name-msi.txt"
  $args = "$Operation ""$Package"" /qn /norestart /L*v ""$log"""
  if ($Operation -eq '/i') { $args += " INSTALLFOLDER=""$bin""" }
  $start = Get-Date
  $process = Start-Process -FilePath msiexec.exe -ArgumentList $args -Wait -PassThru -WindowStyle Hidden
  $records.steps.Add([ordered]@{ name = $Name; exitCode = $process.ExitCode; durationMs = [int]((Get-Date)-$start).TotalMilliseconds })
  if ($process.ExitCode -ne 0) { throw "$Name MSI exited $($process.ExitCode)" }
}
function Run-Smoke([string]$Phase) {
  & $node --experimental-websocket (Join-Path $PSScriptRoot 'release-installed-smoke.js') $exe $profile $evidence $Phase
  if ($LASTEXITCODE -ne 0) { throw "$Phase smoke failed" }
  $records.steps.Add([ordered]@{ name = $Phase; exitCode = 0 })
}
function Stop-IsolatedSupervisor {
  $log = Join-Path $profile 'studio/logs/supervisor.log'
  if (!(Test-Path -LiteralPath $log)) { return }
  $last = Get-Content -LiteralPath $log | Select-String 'supervisor started pid=(\d+)' | Select-Object -Last 1
  if (!$last) { return }
  $owner = [int]$last.Matches[0].Groups[1].Value
  $running = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
  $expected = Join-Path $bin 'resources/app/runtime/node/node.exe'
  if ($running -and $running.ExecutablePath -eq $expected -and $running.CommandLine -match 'supervisor-main\.js') {
    Stop-Process -Id $owner -ErrorAction Stop
    Wait-Process -Id $owner -Timeout 5 -ErrorAction SilentlyContinue
  }
}

try {
  if ($PreviousInstaller) {
    $cleanupPackage = (Resolve-Path -LiteralPath $PreviousInstaller).Path
    Invoke-Msi '/i' 'older-fixture-install' $cleanupPackage
  } else { Invoke-Msi '/i' 'fresh-install' }
  $installed = $true
  if (!(Test-Path -LiteralPath $exe)) { throw 'Installed executable missing' }
  Run-Smoke 'initial'
  if ($PreviousInstaller) {
    Stop-IsolatedSupervisor
    $settings = Join-Path $profile 'studio/data/settings.json'
    $before = (Get-FileHash -LiteralPath $settings).Hash
    Invoke-Msi '/i' 'major-upgrade'
    $cleanupPackage = $msi
    $upgradeLog = Get-Content -LiteralPath (Join-Path $evidence 'major-upgrade-msi.txt') -Raw
    $records.previousProductDetected = $upgradeLog -match 'Property\(S\): WIX_UPGRADE_DETECTED = \{[A-F0-9-]+\}'
    if (!$records.previousProductDetected -or $upgradeLog -notmatch 'Property\(S\): ProductVersion = 1\.0\.0') { throw 'Upgrade transaction mismatch' }
    if ((Get-FileHash -LiteralPath $settings).Hash -ne $before) { throw 'Upgrade rewrote settings before startup' }
  }
  Run-Smoke 'second-process'
  if ($PreviousInstaller) {
    $records.status = 'PASS'
    return
  }
  Stop-IsolatedSupervisor
  Invoke-Msi '/x' 'uninstall'
  $installed = $false
  if (Test-Path -LiteralPath $exe) { throw 'Executable survived uninstall' }
  $settings = Join-Path $profile 'studio/data/settings.json'
  if (!(Test-Path -LiteralPath $settings)) { throw 'Uninstall removed user settings' }
  $before = (Get-FileHash -LiteralPath $settings).Hash
  Invoke-Msi '/i' 'reinstall'
  $installed = $true
  if ((Get-FileHash -LiteralPath $settings).Hash -ne $before) { throw 'Reinstall rewrote settings before startup' }
  Run-Smoke 'after-reinstall'
  $records.status = 'PASS'
} catch {
  $records.error = $_.Exception.Message
  throw
} finally {
  Stop-IsolatedSupervisor
  if ($installed) {
    try { Invoke-Msi '/x' 'isolation-final-uninstall' $cleanupPackage } catch { $records.status = 'PARTIAL'; throw }
  }
  $records | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'installer-verification.json') -Encoding utf8
}
