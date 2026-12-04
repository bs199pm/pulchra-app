' Windows Script Host is a GUI executable: hide PowerShell at process creation,
' before it can display a console while parsing -WindowStyle Hidden.
Option Explicit
Dim shell, command, argument
Set shell = CreateObject("WScript.Shell")
command = """" & shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"""
For Each argument In WScript.Arguments
  command = command & " """ & argument & """"
Next
WScript.Quit shell.Run(command, 0, True)
