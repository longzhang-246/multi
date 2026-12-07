' 查 AI 额度 —— 桌面按钮
' 双击后弹出窗口，显示 DeepSeek / OpenAI / Qwen / WorkBuddy / Codex 的余额与积分
Option Explicit
Dim sh, fso, scriptPath, cmd
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptPath = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Multi 3.0\tools\quota-popup.ps1"

If Not fso.FileExists(scriptPath) Then
  MsgBox "找不到脚本：" & vbCrLf & scriptPath, 48, "查 AI 额度"
  WScript.Quit 1
End If

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & scriptPath & """"
sh.Run cmd, 0, False
