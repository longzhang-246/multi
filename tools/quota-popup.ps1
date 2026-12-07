param([switch]$Console)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:7791'

function Fetch-Quotas {
  try { return (Invoke-RestMethod "$base/api/quotas?refresh=1" -TimeoutSec 120) } catch { return $null }
}

function Build-Text($data) {
  if (-not $data) { return "连不上 Multi 服务（127.0.0.1:7791）。请先打开 Multi 3.0。" }
  $q = $data.quotas
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("查询时间：" + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
  $lines.Add('')
  function Money($v) { if ($null -eq $v) { '0.00' } else { ("{0:N2}" -f [double]$v) } }
  if ($q.deepseek) { if ($q.deepseek.ok) { $lines.Add("DeepSeek      余额 CNY " + (Money $q.deepseek.total)) } else { $lines.Add("DeepSeek      失败：" + $q.deepseek.error) } }
  if ($q.moonshot) { if ($q.moonshot.ok) { $lines.Add("Kimi          余额 CNY " + (Money $q.moonshot.total)) } else { $lines.Add("Kimi          失败：" + $q.moonshot.error) } }
  if ($q.qwen -and -not ($q.aliyun -and $q.aliyun.ok)) { if ($q.qwen.ok) { $lines.Add("Qwen          可用") } else { $lines.Add("Qwen          失败：" + $q.qwen.error) } }
  if ($q.aliyun -and $q.aliyun.ok) { $lines.Add("阿里云/Qwen  余额 CNY " + (Money $q.aliyun.total)) }
  if ($q.volcengine) {
    if ($q.volcengine.ok) {
      $left = $q.volcengine.freeRemainingTokens
      $total = $q.volcengine.freeTotalTokens
      $lines.Add("豆包/火山     免费额度剩余 " + $left + " / " + $total + " tokens")
    } else { $lines.Add("豆包/火山     " + $q.volcengine.error); $lines.Add("              需要火山引擎 AccessKey（volcengine 段）") }
  }
  if ($q.workbuddy) {
    if ($q.workbuddy.ok) {
      $lines.Add("WorkBuddy     积分 " + $q.workbuddy.credits)
      if ($q.workbuddy.checkedIn) { $lines.Add("              今日已签到") }
    } else {
      $lines.Add("WorkBuddy     失败：" + $q.workbuddy.error)
      $lines.Add("              请先手动完全退出 WorkBuddy，再点下面按钮")
    }
  }
  if ($q.codex -and $q.codex.ok) { $lines.Add("Codex 计划    " + $q.codex.plan + " · 5h 已用 " + $q.codex.primaryUsed + "% · 周 已用 " + $q.codex.secondaryUsed + "%") }
  $lines.Add('')
  if ($q.openai -and $q.openai.ok) { $lines.Add("OpenAI        手动余额 `$" + (Money $q.openai.creditUsd)) }
  else { $lines.Add("OpenAI        不提供余额接口（可点「设置 GPT 余额」手动填）") }
  return [string]::Join([Environment]::NewLine, $lines)
}

function Start-WorkBuddyDebug {
  try { Get-Process -Name 'WorkBuddy-app','WorkBuddy','WorkBuddyUpdateService' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}
  Start-Sleep -Seconds 3
  $exe = $null
  $versions = 'C:\Program Files\WorkBuddy\versions'
  if (Test-Path $versions) {
    $exe = Get-ChildItem $versions -Directory |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'WorkBuddy-app.exe' } |
      Where-Object { Test-Path $_ } |
      Select-Object -First 1
  }
  if (-not $exe) {
    foreach ($cand in @('D:\Program Files\wb\WorkBuddy\WorkBuddy.exe', 'C:\Program Files\WorkBuddy\WorkBuddy.exe')) {
      if (Test-Path $cand) { $exe = $cand; break }
    }
  }
  if (-not (Test-Path $exe)) { return $false }
  # 关键：环境里若有 ELECTRON_RUN_AS_NODE=1，Electron 会被当成 Node 直接退出
  $env:ELECTRON_RUN_AS_NODE = $null
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  Start-Process -FilePath $exe -ArgumentList '--remote-debugging-port=9333' -WorkingDirectory (Split-Path $exe) | Out-Null
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 2
    try { $null = Invoke-RestMethod 'http://127.0.0.1:9333/json' -TimeoutSec 2; return $true } catch { }
  }
  return $false
}

if ($Console) {
  Write-Host (Build-Text (Fetch-Quotas))
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = '查 AI 额度'
$form.Width = 880
$form.Height = 480
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)

$box = New-Object System.Windows.Forms.TextBox
$box.Multiline = $true
$box.ReadOnly = $true
$box.ScrollBars = 'Vertical'
$box.Dock = 'Fill'
$box.Font = New-Object System.Drawing.Font('Consolas', 10)
$box.Text = '正在查询…'

$panel = New-Object System.Windows.Forms.Panel
$panel.Dock = 'Bottom'
$panel.Height = 46

$debugBtn = New-Object System.Windows.Forms.Button
$debugBtn.Text = '启动 WorkBuddy 调试模式并查询'
$debugBtn.Width = 240
$debugBtn.Height = 32
$debugBtn.Left = 10
$debugBtn.Top = 7

$refreshBtn = New-Object System.Windows.Forms.Button
$refreshBtn.Text = '重新查询'
$refreshBtn.Width = 90
$refreshBtn.Height = 32
$refreshBtn.Left = 260
$refreshBtn.Top = 7

$panelBtn = New-Object System.Windows.Forms.Button
$panelBtn.Text = '打开额度面板配置'
$panelBtn.Width = 150
$panelBtn.Height = 32
$panelBtn.Left = 360
$panelBtn.Top = 7

$closeBtn = New-Object System.Windows.Forms.Button
$closeBtn.Text = '关闭'
$closeBtn.Width = 70
$closeBtn.Height = 32
$closeBtn.Left = 520
$closeBtn.Top = 7

$panel.Controls.Add($debugBtn)
$panel.Controls.Add($refreshBtn)
.Controls.Add($panelBtn)
$panel.Controls.Add($closeBtn)
$form.Controls.Add($box)
$form.Controls.Add($panel)

$refreshBtn.Add_Click({ $script:box.Text = Build-Text (Fetch-Quotas) })
$debugBtn.Add_Click({
  $script:box.Text = "正在启动 WorkBuddy 调试模式…（会重启 WorkBuddy，最多等 40 秒）"
  $form.Refresh()
  $ok = Start-WorkBuddyDebug
  if (-not $ok) {
    $script:box.Text = (Build-Text (Fetch-Quotas)) + [Environment]::NewLine + [Environment]::NewLine + '⚠ WorkBuddy 调试端口仍未打开（9333 未监听）。'
  } else {
    $script:box.Text = (Build-Text (Fetch-Quotas))
  }
})
$closeBtn.Add_Click({ $form.Close() })
$gptBtn.Add_Click({
  Add-Type -AssemblyName Microsoft.VisualBasic
  $v = [Microsoft.VisualBasic.Interaction]::InputBox('输入 OpenAI 账户当前余额（美元），软件会记住这个数字：', '设置 GPT 余额', '10')
  if (-not $v) { return }
  $amount = 0.0
  if (-not [double]::TryParse($v, [ref]$amount)) {
    [void][System.Windows.Forms.MessageBox]::Show('请输入数字，例如 18.5', '提示')
    return
  }
  try {
    $body = @{ amountUsd = $amount; note = 'manual' } | ConvertTo-Json
    Invoke-RestMethod 'http://127.0.0.1:7791/api/quotas/manual' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null
    $script:box.Text = Build-Text (Fetch-Quotas)
  } catch {
    [void][System.Windows.Forms.MessageBox]::Show('保存失败：' + $_.Exception.Message, '提示')
  }
})
$panelBtn.Add_Click({
  $p = 'C:\Users\user\Desktop\额度面板\额度面板.exe'
  if (Test-Path $p) { Start-Process -FilePath $p } else { [void][System.Windows.Forms.MessageBox]::Show('找不到额度面板', '提示') }
})

$form.Shown.Add({
  $script:box.Text = Build-Text (Fetch-Quotas)
})
[void]$form.ShowDialog()