' Runs hub-keepalive.ps1 with no visible window (used by the "AI Studio Hub - Keep alive" scheduled task).
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
ps1 = fso.GetParentFolderName(WScript.ScriptFullName) & "\hub-keepalive.ps1"
sh.Run "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1 & """", 0, False
