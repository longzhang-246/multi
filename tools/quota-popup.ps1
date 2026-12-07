param([switch]$Console)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:7791'

$data = $null
try { $data = Invoke-RestMethod "$base/api/quotas" -TimeoutSec 120 } catch { $data = $null }

if (-not $data) {
  $msg = "连不上 Multi 服务（127.0.0.1:7791）。请先打开 Multi 3.0，再点这个按钮。"
  if ($Console) { Write-Host $msg } else {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show($msg, '查 AI 额度', 'OK', 'Warning')
  }
  exit 1
}

$q = $data.quotas
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("查询时间：" + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
$lines.Add('')

function Money($v) { if ($null -eq $v) { return '0.00' } else { return ("{0:N2}" -f [double]$v) } }

if ($q.deepseek) {
  if ($q.deepseek.ok) { $lines.Add("DeepSeek      余额 CNY " + (Money $q.deepseek.total)) }
  else { $lines.Add("DeepSeek      查询失败：" + $q.deepseek.error) }
}
if ($q.moonshot) {
  if ($q.moonshot.ok) { $lines.Add("Kimi          余额 CNY " + (Money $q.moonshot.total)) }
  else { $lines.Add("Kimi          查询失败：" + $q.moonshot.error) }
}
if ($q.qwen) {
  if ($q.qwen.ok) { $lines.Add("Qwen          可用（" + $q.qwen.remaining + "）") }
  else { $lines.Add("Qwen          查询失败：" + $q.qwen.error) }
}
if ($q.volcengine) {
  if ($q.volcengine.ok) { $lines.Add("豆包/火山     免费额度剩余 " + $q.volcengine.freeRemainingTokens + " tokens") }
  else { $lines.Add("豆包/火山     未配置 AccessKey") }
}
if ($q.workbuddy) {
  if ($q.workbuddy.ok) {
    $lines.Add("WorkBuddy     积分 " + $q.workbuddy.credits)
    if ($q.workbuddy.checkedIn) { $lines.Add("              今日已签到") }
  } else {
    $lines.Add("WorkBuddy     查询失败：" + $q.workbuddy.error)
    $lines.Add("              需要 WorkBuddy 以调试端口 9333 启动")
  }
}
if ($q.codex -and $q.codex.ok) {
  $lines.Add("Codex 计划    " + $q.codex.plan + " · 5h 已用 " + $q.codex.primaryUsed + "% · 周 已用 " + $q.codex.secondaryUsed + "%")
}
$lines.Add('')
$lines.Add("OpenAI        不提供余额接口，只能看用量面板")

$text = [string]::Join([Environment]::NewLine, $lines)

if ($Console) {
  Write-Host $text
} else {
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($text, '查 AI 额度', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
}
