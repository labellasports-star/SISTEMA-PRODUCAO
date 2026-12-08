Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = baseDir & "\iniciar-servidor-servico.bat"
WshShell.CurrentDirectory = baseDir
WshShell.Run "cmd.exe /c """ & batPath & """", 0, False
