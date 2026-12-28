' Kokomi Android emulator launcher - starts the emulator without any console (cmd) window.
' Usage:
'   double-click this file, or
'   wscript.exe //nologo launch-emulator.vbs [avd-name] [extra emulator args...]
' Default AVD: kokomi_api36
Option Explicit

Dim sh, fso, sdk, emu, avdHome, avd, cmd, i
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

sdk = sh.ExpandEnvironmentStrings("%ANDROID_SDK_ROOT%")
If sdk = "%ANDROID_SDK_ROOT%" Or Len(sdk) = 0 Then sdk = sh.ExpandEnvironmentStrings("%ANDROID_HOME%")
If sdk = "%ANDROID_HOME%" Or Len(sdk) = 0 Then sdk = "D:\AndroidDev\Sdk"
emu = fso.BuildPath(sdk, "emulator\emulator.exe")
If Not fso.FileExists(emu) Then emu = "D:\AndroidDev\Sdk\emulator\emulator.exe"
If Not fso.FileExists(emu) Then
  MsgBox "Cannot find emulator.exe:" & vbCrLf & emu, vbCritical, "Kokomi Emulator"
  WScript.Quit 1
End If

avd = "kokomi_api36"
If WScript.Arguments.Count >= 1 Then avd = WScript.Arguments(0)

avdHome = sh.ExpandEnvironmentStrings("%ANDROID_AVD_HOME%")
If avdHome = "%ANDROID_AVD_HOME%" Or Len(avdHome) = 0 Then avdHome = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.android\avd"
If Not fso.FolderExists(fso.BuildPath(avdHome, avd & ".avd")) Then
  MsgBox "Cannot find AVD """ & avd & """ in " & avdHome, vbCritical, "Kokomi Emulator"
  WScript.Quit 1
End If

' The same stable flags used for Kokomi's emulator; anything after the AVD name is passed through.
cmd = Chr(34) & emu & Chr(34) & " -avd " & avd & " -gpu host -no-audio -memory 3072 -cores 2 -no-boot-anim"
For i = 1 To WScript.Arguments.Count - 1
  cmd = cmd & " " & QuoteArg(WScript.Arguments(i))
Next

' Window style 0 = hidden: the console host that emulator.exe would normally open never appears.
' False = do not wait, the launcher exits at once and the emulator keeps running.
sh.CurrentDirectory = fso.GetParentFolderName(emu)
sh.Run cmd, 0, False

Function QuoteArg(a)
  If InStr(a, " ") > 0 Or InStr(a, """") > 0 Then
    QuoteArg = Chr(34) & Replace(a, Chr(34), Chr(34) & Chr(34)) & Chr(34)
  Else
    QuoteArg = a
  End If
End Function
