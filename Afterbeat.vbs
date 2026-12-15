' Starts Afterbeat without a console window (normal use). Use start.cmd for first-time setup and dev logs.
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
exe = dir & "\node_modules\electron\dist\electron.exe"
If CreateObject("Scripting.FileSystemObject").FileExists(exe) Then
  sh.Run """" & exe & """ """ & dir & """", 0, False
Else
  sh.Run "cmd /c """ & dir & "\start.cmd""", 1, False
End If
