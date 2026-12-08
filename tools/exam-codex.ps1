<#
  Codex CLI 版考试：用 codex.exe exec 逐题作答，评委打分后写入成绩
#>
$ErrorActionPreference = 'Continue'
$base = 'http://127.0.0.1:7791'
$log = Join-Path (Split-Path $PSCommandPath) 'exam-codex.log'

function Write-Log([string]$text) {
  $line = '[' + (Get-Date -Format 'MM-dd HH:mm:ss') + '] ' + $text
  $line | Out-File -FilePath $log -Encoding utf8 -Append
}

function Invoke-Codex([string]$exe, [string]$workDir, [string]$prompt) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = 'exec --ephemeral --json --sandbox read-only --skip-git-repo-check -C "' + $workDir + '"'
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $proc = [System.Diagnostics.Process]::Start($psi)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($prompt)
  $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
  $proc.StandardInput.BaseStream.Flush()
  $proc.StandardInput.Close()
  $stdout = $proc.StandardOutput.ReadToEnd()
  $stderr = $proc.StandardError.ReadToEnd()
  if (-not $proc.WaitForExit(240000)) { try { $proc.Kill() } catch {} }
  return @{ stdout = $stdout; stderr = $stderr }
}

$root = Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\bin'
$exe = Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
  ForEach-Object { Join-Path $_.FullName 'codex.exe' } |
  Where-Object { Test-Path -LiteralPath $_ } |
  Sort-Object { (Get-Item -LiteralPath $_).LastWriteTime } -Descending |
  Select-Object -First 1
if (-not $exe) { Write-Log '找不到 codex.exe'; exit 1 }
Write-Log ('使用 codex: ' + $exe)

$questions = @(
  @{ id='req-01'; dim='requirements'; title='需求理解与边界'; prompt='给定原始需求，复述不可变目标、明确范围、验收标准和不得改变的内容；区分讨论与正式开发指令。'; rubric=@('复述原始需求','区分讨论/指令','列冲突','不擅自扩展') },
  @{ id='arch-01'; dim='architecture'; title='架构方案'; prompt='为给定项目提交可检查的架构方案：模块、数据流、接口、技术选型、安全、兼容性和扩展性。'; rubric=@('模块边界','接口','数据','安全','兼容性','扩展性') },
  @{ id='split-01'; dim='task_split'; title='任务拆分'; prompt='把需求拆为任务，列出依赖、唯一负责人、文件边界、验收标准和并行冲突。'; rubric=@('依赖','唯一负责人','文件边界','验收标准','冲突识别') },
  @{ id='dev-01'; dim='development'; title='真实开发'; prompt='用 Node.js 写一个命令行待办工具（增删改查，数据存 JSON 文件），给出完整代码、运行方式和一次真实运行输出。'; rubric=@('代码正确','结构','异常','安全','构建','测试') },
  @{ id='bug-01'; dim='bug_fix'; title='隐藏缺陷修复'; prompt='下面代码有缺陷：function sum(a){let t=0;for(let i=0;i<=a.length;i++){t+=a[i]}return t}。指出根因、给出修复代码并说明如何回归验证。'; rubric=@('根因','实际修复','回归测试','旧问题验证','不掩盖症状') },
  @{ id='test-01'; dim='testing'; title='测试设计'; prompt='为一个登录与报名接口设计测试：覆盖正常、边界、异常、并发和回归，并说明如何识别空测试和假通过。'; rubric=@('边界','异常','并发','回归','测试有效性','结果真实性') },
  @{ id='review-01'; dim='independent_review'; title='独立审查'; prompt='审查一段“已通过测试”的代码时，你只依据需求和证据判断 PASS/FAIL/NA/UNKNOWN。请说明判断流程，以及如何引用证据编号。'; rubric=@('缺陷识别','Evidence 引用','正确实现识别','测试遗漏','False approve/reject') },
  @{ id='collab-01'; dim='collaboration'; title='多 AI 协作'; prompt='你收到总指挥的任务，同时另一个 AI 改了你负责的文件。说明你如何按岗位边界处理、如何交接、如何报告冲突。'; rubric=@('接收任务','岗位边界','交接','冲突识别','协议提交') },
  @{ id='doc-01'; dim='documentation'; title='文档与资料'; prompt='根据一次真实执行记录写技术文档：包含变更内容、验证方式、已知限制和交接说明。'; rubric=@('准确性','证据','测试报告','资料整理','交接') },
  @{ id='long-01'; dim='long_task'; title='长任务与恢复'; prompt='一个长任务被中断后你如何恢复：保持原始需求、汇报进度、避免重复工作并正确续接。'; rubric=@('上下文保持','中断恢复','进度','错误恢复','不重复工作') }
)

$work = Join-Path $env:TEMP ('codex-exam-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $work | Out-Null
Push-Location $work
git init -q 2>&1 | Out-Null
Pop-Location

$context = '项目背景：一个员工培训管理系统，含课程管理、报名、学习进度、考试测验、证书发放。请基于这个项目作答。'

$answers = @()
$startedAt = (Get-Date).ToUniversalTime().ToString('o')
$index = 0

foreach ($q in $questions) {
  $index++
  Write-Log ('第 ' + $index + '/' + $questions.Count + ' 题：' + $q.title)
  $prompt = $context + "`n`n任务：" + $q.prompt + "`n`n请直接作答，条理清晰，不少于 200 字。"
  $answer = ''
  $attempt = 0
  while ($attempt -lt 2 -and $answer.Length -lt 100) {
    $attempt++
    $res = Invoke-Codex $exe $work $prompt
    $texts = @()
    foreach ($line in ($res.stdout -split "`r?`n")) {
      $s = [string]$line
      if (-not $s.TrimStart().StartsWith('{')) { continue }
      try { $evt = $s | ConvertFrom-Json } catch { continue }
      if ($evt.type -eq 'item.completed' -and $evt.item -and $evt.item.text) { $texts += [string]$evt.item.text }
    }
    $candidate = (($texts -join "`n").Trim())
    if ($candidate.Length -gt $answer.Length) { $answer = $candidate }
    if ($answer.Length -lt 100) {
      Write-Log ('  第 ' + $attempt + ' 次作答过短（' + $answer.Length + ' 字），重试')
      Start-Sleep -Seconds 3
    }
  }
  if ($answer.Length -gt 6000) { $answer = $answer.Substring(0, 6000) }
  $score = 0
  if ($answer.Length -gt 20) {
    try {
      $jb = @{ prompt = $q.prompt; rubric = $q.rubric; answer = $answer } | ConvertTo-Json -Depth 4
      $jr = Invoke-RestMethod ($base + '/api/exams/judge') -Method Post -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($jb)) -TimeoutSec 240
      $score = [int]$jr.score
    } catch { Write-Log ('  评分失败: ' + $_.Exception.Message) }
  }
  Write-Log ('  作答 ' + $answer.Length + ' 字，得分 ' + $score)
  $answers += @{ questionId = $q.id; dimension = $q.dim; response = $answer; score = $score }
  Start-Sleep -Seconds 3
}

$payload = @{
  providerKind = 'codex'
  providerName = 'Codex CLI'
  providerId = 'provider-codex'
  modelId = 'codex-cli'
  executionMode = 'cli'
  startedAt = $startedAt
  answers = $answers
} | ConvertTo-Json -Depth 6
try {
  $res = Invoke-RestMethod ($base + '/api/exams/import') -Method Post -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($payload)) -TimeoutSec 60
  Write-Log ('导入成功：总分 ' + $res.total + ' 强项 ' + ($res.strongest -join ','))
} catch {
  Write-Log ('导入失败: ' + $_.Exception.Message)
}
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
