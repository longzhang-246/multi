Option Explicit
Dim fso, sh, base, env, exePath, appPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
Set env = sh.Environment("PROCESS")
On Error Resume Next
env.Remove "ELECTRON_RUN_AS_NODE"
env.Remove "no_proxy"
env.Remove "NO_PROXY"
On Error GoTo 0
exePath = base & "\runtime\electron\electron.exe"
appPath = base & "\desktop-shell"
If Not fso.FileExists(exePath) Then
  MsgBox "Multi 3.0 runtime is missing. Please reinstall.", 16, "Multi 3.0"
  WScript.Quit 1
End If
sh.CurrentDirectory = base
sh.Run Chr(34) & exePath & Chr(34) & " " & Chr(34) & appPath & Chr(34), 1, False
