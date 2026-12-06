Option Explicit
Dim fso, sh, base, dataDir
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
dataDir = fso.BuildPath(base, "data")
If Not fso.FolderExists(dataDir) Then fso.CreateFolder dataDir
sh.CurrentDirectory = base
' Hide the Node service window; log to data\server.log.
sh.Run "cmd /c node dist\src\cli.js serve > data\server.log 2>&1", 0, False
WScript.Sleep 2500
sh.Run "http://127.0.0.1:7791/group-chat.html", 1, False
