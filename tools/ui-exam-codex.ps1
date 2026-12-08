<#
  Codex CLI 的 UI 专项考试：产出页面 → 静态检查 + 评委打分 → 写入 ui-exams.json
#>
$ErrorActionPreference = 'Continue'
$base = 'http://127.0.0.1:7791'
$log = Join-Path (Split-Path $PSCommandPath) 'ui-exam-codex.log'

function Write-Log([string]$t) { ('[' + (Get-Date -Format 'HH:mm:ss') + '] ' + $t) | Out-File $log -Encoding utf8 -Append }

$root = Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\bin'
$exe = Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
  ForEach-Object { Join-Path $_.FullName 'codex.exe' } |
  Where-Object { Test-Path -LiteralPath $_ } |
  Sort-Object { (Get-Item -LiteralPath $_).LastWriteTime } -Descending |
  Select-Object -First 1
if (-not $exe) { Write-Log '找不到 codex.exe'; exit 1 }

function Invoke-Codex([string]$workDir, [string]$prompt) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = 'exec --ephemeral --json --sandbox read-only --skip-git-repo-check -C "' + $workDir + '"'
  $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $proc = [System.Diagnostics.Process]::Start($psi)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($prompt)
  $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
  $proc.StandardInput.BaseStream.Flush()
  $proc.StandardInput.Close()
  $out = $proc.StandardOutput.ReadToEnd()
  $proc.WaitForExit(300000) | Out-Null
  $texts = @()
  foreach ($line in ($out -split "`r?`n")) {
    $s = [string]$line
    if (-not $s.TrimStart().StartsWith('{')) { continue }
    try { $evt = $s | ConvertFrom-Json } catch { continue }
    if ($evt.type -eq 'item.completed' -and $evt.item -and $evt.item.text) { $texts += [string]$evt.item.text }
  }
  return (($texts -join "`n").Trim())
}

function Get-StaticScore([string]$html) {
  $checks = [ordered]@{
    'viewport' = $html -match '<meta[^>]+name=\"viewport\"'
    '响应式断点' = $html -match '@media[^{]*(max|min)-width'
    '减弱动效' = $html -match 'prefers-reduced-motion'
    '焦点样式' = $html -match ':focus'
    '无障碍属性' = $html -match 'aria-|role='
    '设计令牌' = $html -match ':root\s*\{|--[a-z-]+:'
    '空状态' = $html -match '空|没有数据|暂无'
    '加载状态' = $html -match '加载|loading|skeleton'
    '错误状态' = $html -match '错误|失败|error'
    '材质层次' = $html -match 'backdrop-filter|box-shadow'
  }
  $passed = @($checks.Keys | Where-Object { $checks[$_] })
  $missing = @($checks.Keys | Where-Object { -not $checks[$_] })
  return @{ score = [math]::Round($passed.Count / $checks.Count * 100); missing = $missing }
}

$tasks = @(
  @{ id = 'ui-settings'; title = '设置页'; prompt = '用单文件 HTML（内联 CSS/JS）做一个「账户设置」页面：头像、昵称、通知开关、语言选择、删除账户。要求响应式、键盘可操作、状态完整。只输出 HTML 代码，不要解释。'; rubric = @('信息层级','表单可用性','响应式','键盘可达','状态完整') },
  @{ id = 'ui-list'; title = '列表页'; prompt = '用单文件 HTML 做一个「订单列表」页面：搜索框、筛选、列表、分页，必须有空状态、加载状态、错误状态、成功状态，列表项可键盘聚焦。只输出 HTML 代码。'; rubric = @('空/加载/错误状态','搜索与筛选','列表可读性','键盘焦点','响应式') },
  @{ id = 'ui-motion'; title = '抽屉组件'; prompt = '用单文件 HTML 做一个底部抽屉：按钮打开、可拖拽关闭、松手按速度决定关闭或回弹、按下有即时反馈、支持 prefers-reduced-motion。只输出 HTML 代码。'; rubric = @('按下即时反馈','拖拽跟手','速度决定落点','可打断','减弱动效') }
)

$guidePath = 'C:\Users\user\AppData\Local\Programs\Multi 3.0\docs\ui-design-guide.md'
$guide = ''
if (Test-Path $guidePath) { $guide = (Get-Content $guidePath -Raw -Encoding UTF8); if ($guide.Length -gt 2600) { $guide = $guide.Substring(0, 2600) } }
$work = Join-Path $env:TEMP ('codex-ui-' + [guid]::NewGuid().ToString('N').Substring(0, 6))
New-Item -ItemType Directory -Force -Path $work | Out-Null
Push-Location $work; git init -q 2>&1 | Out-Null; Pop-Location

$details = @()
$scores = @()
foreach ($t in $tasks) {
  Write-Log ('题目：' + $t.title)
  $html = Invoke-Codex $work ("必须遵守以下设计规范：`n" + $guide + "`n`n" + $t.prompt)
  $html = ($html -replace '(?s)^```[a-zA-Z]*\s*', '') -replace '(?s)\s*```$', ''
  $static = Get-StaticScore $html
  $judge = 0
  if ($html.Length -gt 200) {
    try {
      $jb = @{ prompt = $t.prompt; rubric = $t.rubric; answer = $html.Substring(0, [Math]::Min(5000, $html.Length)) } | ConvertTo-Json -Depth 4
      $jr = Invoke-RestMethod ($base + '/api/exams/judge') -Method Post -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($jb)) -TimeoutSec 300
      $judge = [int]$jr.score * 10
    } catch { Write-Log ('  评委失败: ' + $_.Exception.Message) }
  }
  $total = [math]::Round($static.score * 0.5 + $judge * 0.5)
  $scores += $total
  $details += @{ id = $t.id; static = $static.score; judge = $judge; total = $total; missing = $static.missing }
  Write-Log ('  静态 ' + $static.score + ' / 评委 ' + $judge + ' → ' + $total)
}

$ui = if ($scores.Count) { [math]::Round(($scores | Measure-Object -Average).Average) } else { 0 }
$uiFile = 'C:\Users\user\AppData\Local\Programs\Multi 3.0\data\ui-exams.json'
$records = @()
if (Test-Path $uiFile) {
  try {
    $parsed = Get-Content $uiFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $records = @($(if ($parsed.records) { $parsed.records } else { $parsed }))
  } catch { $records = @() }
}
$records += @{ providerId = 'provider-codex'; providerKind = 'codex'; providerName = 'Codex CLI'; modelId = 'codex-cli'; ui = $ui; detail = $details; completedAt = (Get-Date).ToUniversalTime().ToString('o') }
@{ records = $records } | ConvertTo-Json -Depth 12 | Set-Content -Path $uiFile -Encoding UTF8
$raw = [System.IO.File]::ReadAllText($uiFile, [System.Text.Encoding]::UTF8)
[System.IO.File]::WriteAllText($uiFile, $raw, (New-Object System.Text.UTF8Encoding($false)))
Write-Log ('写入完成：Codex UI = ' + $ui)
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
