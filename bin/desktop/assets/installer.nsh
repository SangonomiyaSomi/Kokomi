; Kokomi additions to the Windows installer (electron-builder includes this file, see "nsis.include" in package.json).
; Local acceptance build 0.1.0-alpha.1 (2026-12-27, v3): one-click per-user installer with the WebView2 transparent
; constellation guide that reuses the SAME React <ConstellationSplash /> built for Electron startup / Onboarding finishing.
;   Install:   run installer -> customInit releases assets/guide (KokomiGuide.exe + WebView2 SDK + guide.html/assets/art)
;              to %TEMP%\KokomiGuide-<pid>, starts KokomiGuide.exe --mode install --signal --installdir --pid, then
;              calls SetSilent silent and waits (no NSIS window ever appears) for the guide's signal files:
;                <signal>\reject -> "本次拒绝": remove temp guide, Quit (nothing installed).
;                <signal>\accept -> "迎接心海": NSIS keeps installing silently in the background (files, shortcuts)
;              while the guide keeps showing the star-track animation / waiting text. No TTS attachments are bundled in this local package. When the installer process exits,
;              the guide verifies Kokomi.exe exists, fades its page out and starts <installdir>\Kokomi.exe itself
;              (inherits the installer environment), so the first launch shows the React startup star-track.
;   Uninstall: electron-builder's uninstaller is moved to <installdir>\guide\Kokomi-uninstall-core.exe and the guide's
;              assets are installed into <installdir>\guide\. "Uninstall Kokomi.exe" (same registry UninstallString) is a
;              copy of KokomiGuide.exe; as a wrapper it copies guide\ to %TEMP%\KokomiUninstallGuide-<pid>, launches the
;              copy with --mode uninstall --installdir <dir> and exits. The WebView2 guide shows the all-lit constellation +
;              "心海，不希望你离开…" -> click -> custom dialog "下次再见" / "本次拒绝". "本次拒绝" exits; "下次再见"
;              plays the reverse un-light animation with "心海，期待与你再次同行…" while running the core uninstaller
;              silently (/S), keeps the guide on screen until uninstall finishes, then fades out and exits.
;   Silent/upgrade calls (/S, --updated) never show the guide. Saved as UTF-8 with BOM so NSIS reads Chinese correctly.

ManifestDPIAware true
!ifndef BUILD_UNINSTALLER
Var KokomiTtsPack
Var KokomiTtsExit
Var KokomiModelsPack
Var KokomiModelsHome
Var KokomiModelsExit
Var KokomiModelsTmp
!endif
SetFont /LANG=2052 "Microsoft YaHei UI" 9   ; zh_CN

!define KOKOMI_GUIDE_DIR "D:\Github Library\SangonomiyaKokomi\bin\desktop\assets\guide"

; Never ask "for me or for everyone": always for this user, without admin rights.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInit
  !ifndef BUILD_UNINSTALLER
  ; Only a normal interactive install shows the guide. /S, --updated and the inner core never do.
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--updated" $R1
  ${If} ${Errors}
    ${IfNot} ${Silent}
      ClearErrors
      ${GetOptions} $R0 "--kokomi-core" $R1
      ${If} ${Errors}
        ; --- release the WebView2 guide resources to a unique TEMP folder (kept alive until the guide exits) ---
        StrCpy $R6 "$TEMP\KokomiSignals"
        CreateDirectory "$R6"
        StrCpy $R7 "$TEMP\KokomiGuide"
        CreateDirectory "$R7"
        SetOutPath "$R7"
        File /r "${KOKOMI_GUIDE_DIR}\*"
        SetOutPath "$INSTDIR"
        ; Hide every NSIS window from here on: the WebView2 guide is the only visible UI until the app starts.
        SetSilent silent
        Exec '"$R7\KokomiGuide.exe" --mode install --signal "$R6" --installdir "$INSTDIR" --temp "$R7"'

        ; --- wait for the user's custom on-page choice (no native dialog, no visible installer window) ---
        StrCpy $R8 0
        kokomiWaitAccept:
          IfFileExists "$R6\reject" 0 kokomiCheckAccept
            ; "本次拒绝": the guide is closing itself; give it a moment, remove temp resources and quit without installing.
            Sleep 1000
            RMDir /r "$R7"
            RMDir /r "$R6"
            Quit
          kokomiCheckAccept:
          IfFileExists "$R6\accept" 0 kokomiWaitNext
            Goto kokomiAccepted
          kokomiWaitNext:
          Sleep 120
          IntOp $R8 $R8 + 1
          IntCmp $R8 15000 0 kokomiWaitAccept kokomiWaitTimeout
        kokomiWaitTimeout:
          ; no choice after ~30 minutes: close the guide and exit without installing
          Delete "$R6\reject"
          FileOpen $R9 "$R6\reject" w
          FileWrite $R9 "timeout"
          FileClose $R9
          Sleep 1200
          RMDir /r "$R7"
          RMDir /r "$R6"
          Quit
        kokomiAccepted:
          ; "迎接心海": the guide is playing the animation; we now install completely silently in the background.
      ${EndIf}
    ${EndIf}
  ${EndIf}
  !endif
!macroend

; v12: tts.7z next to the installer is extracted into the user data home (OPENFISH_HOME or %USERPROFILE%\.kokomi).
!macro customInstall
  ; --- keep the original updater cache clean-up hooks ---
  Delete "$LOCALAPPDATA\openfish-desktop-updater\installer.exe"
  RMDir "$LOCALAPPDATA\openfish-desktop-updater"
  Delete "$LOCALAPPDATA\kokomi-desktop-updater\installer.exe"
  RMDir "$LOCALAPPDATA\kokomi-desktop-updater"

  ; --- v12: release 7z once into $PLUGINSDIR (shared by runtime + model extraction) ---
  InitPluginsDir
  File /oname=$PLUGINSDIR\7z.exe "${BUILD_RESOURCES_DIR}\7z\7z.exe"
  File /oname=$PLUGINSDIR\7z.dll "${BUILD_RESOURCES_DIR}\7z\7z.dll"

  ; --- install the WebView2 guide resources into <installdir>\guide (used later by the guided uninstaller) ---
  SetOutPath "$INSTDIR\guide"
  File /r "${KOKOMI_GUIDE_DIR}\*"
  SetOutPath "$INSTDIR"
  ; --- custom uninstall entry: electron-builder's uninstaller becomes the core in guide\, the guide wrapper takes its place ---
  IfFileExists "$INSTDIR\${UNINSTALL_FILENAME}" 0 kokomiUninstDone
    Delete "$INSTDIR\guide\Kokomi-uninstall-core.exe"
    ClearErrors
    Rename "$INSTDIR\${UNINSTALL_FILENAME}" "$INSTDIR\guide\Kokomi-uninstall-core.exe"
    IfErrors kokomiUninstDone
    CopyFiles /SILENT "$INSTDIR\guide\KokomiGuide.exe" "$INSTDIR\${UNINSTALL_FILENAME}"
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$INSTDIR\${UNINSTALL_FILENAME}" /currentuser'
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString '"$INSTDIR\${UNINSTALL_FILENAME}" /currentuser /S'
  kokomiUninstDone:

  ; --- v10 (2026-12-28): local TTS runtime as split 7z volumes beside the installer ---
  ; A single NSIS exe is limited to 2 GB, so the ~9 GB runtime is NOT embedded. Put Kokomi-TTS-runtime.7z.001/.002
  ; next to this installer; at install time they are extracted to $INSTDIR\resources\tts (archive top folder: tts).
  ; Without the volumes the app still installs normally and voice stays on text until the runtime is added later.
  StrCpy $KokomiTtsPack "$EXEDIR\Kokomi-TTS-runtime.7z.001"
  IfFileExists "$KokomiTtsPack" 0 kokomiTtsSkip
    DetailPrint "Kokomi: extracting local TTS runtime from $KokomiTtsPack ..."
    CreateDirectory "$INSTDIR\resources"
    nsExec::ExecToLog '"$PLUGINSDIR\7z.exe" x -y -bd "-o$INSTDIR\resources" "$KokomiTtsPack"'
    Pop $KokomiTtsExit
    IfFileExists "$INSTDIR\resources\tts\tts_server.py" kokomiTtsExtracted 0
      DetailPrint "Kokomi: TTS runtime extraction failed (7z exit $KokomiTtsExit); voice stays on text until reinstalled."
      Goto kokomiTtsSkip
    kokomiTtsExtracted:
    DetailPrint "Kokomi: local TTS runtime extracted to $INSTDIR\resources\tts."
  kokomiTtsSkip:

  ; --- v12 (2026-12-28): optional voice model pack (tts.7z) beside the installer -> user data home ---
  ; tts.7z has top-level folder "tts" (flat layout: tts\s1v3.ckpt, tts\gsv-v5-pretrained\..., tts\974e...).
  ; Target: OPENFISH_HOME when set (tests / custom data home), otherwise %USERPROFILE%\.kokomi.
  ; Existing complete models (flat or nested) are kept: extraction is skipped when both main weights exist.
  ; Models and chats are user data: the uninstaller never deletes them.
  StrCpy $KokomiModelsPack "$EXEDIR\tts.7z"
  IfFileExists "$KokomiModelsPack" 0 kokomiModelsDone
    ReadEnvStr $KokomiModelsHome "OPENFISH_HOME"
    StrCmp $KokomiModelsHome "" 0 kokomiModelsHomeEnv
      StrCpy $KokomiModelsHome "$PROFILE\.kokomi"
      Goto kokomiModelsHomeReady
    kokomiModelsHomeEnv:
      StrCpy $KokomiModelsTmp $KokomiModelsHome 1 -1
      StrCmp $KokomiModelsTmp "\" 0 kokomiModelsHomeReady
      StrCpy $KokomiModelsHome $KokomiModelsHome -1
    kokomiModelsHomeReady:
    IfFileExists "$KokomiModelsHome\tts\s1v3.ckpt" 0 kokomiModelsCheckNested
      IfFileExists "$KokomiModelsHome\tts\gsv-v5-pretrained\s2Gv5turbo.pth" kokomiModelsAlready 0
      Goto kokomiModelsCheckNested
    kokomiModelsCheckNested:
    IfFileExists "$KokomiModelsHome\tts\GPT_SoVITS\pretrained_models\s1v3.ckpt" 0 kokomiModelsExtract
      IfFileExists "$KokomiModelsHome\tts\GPT_SoVITS\pretrained_models\gsv-v5-pretrained\s2Gv5turbo.pth" kokomiModelsAlready 0
    kokomiModelsExtract:
    DetailPrint "Kokomi: extracting voice models from $KokomiModelsPack to $KokomiModelsHome\tts ..."
    CreateDirectory "$KokomiModelsHome"
    nsExec::ExecToLog '"$PLUGINSDIR\7z.exe" x -y -bd "-o$KokomiModelsHome" "$KokomiModelsPack"'
    Pop $KokomiModelsExit
    IfFileExists "$KokomiModelsHome\tts\s1v3.ckpt" kokomiModelsExtracted 0
      DetailPrint "Kokomi: voice model extraction failed (7z exit $KokomiModelsExit); voice stays on text until models are provided in the data folder."
      Goto kokomiModelsDone
    kokomiModelsExtracted:
    DetailPrint "Kokomi: voice models extracted to $KokomiModelsHome\tts."
    Goto kokomiModelsDone
  kokomiModelsAlready:
    DetailPrint "Kokomi: existing voice models found in $KokomiModelsHome\tts; skipped tts.7z extraction."
  kokomiModelsDone:

  ; --- tell the foreground WebView2 guide that the silent installation is complete ---
  CreateDirectory "$TEMP\KokomiSignals"
  FileOpen $R9 "$TEMP\KokomiSignals\done" w
  FileWrite $R9 "done"
  FileClose $R9
  ; NOTE: the freshly installed app is NOT started from here. The foreground WebView2 guide detects this installer
  ; process exiting, fades out and starts <installdir>\Kokomi.exe itself (inheriting the installer's environment).
!macroend

!macro customUnInstall
  ; keep the original updater cache clean-up hooks
  Delete "$LOCALAPPDATA\openfish-desktop-updater\installer.exe"
  RMDir "$LOCALAPPDATA\openfish-desktop-updater"
  Delete "$LOCALAPPDATA\kokomi-desktop-updater\installer.exe"
  RMDir "$LOCALAPPDATA\kokomi-desktop-updater"
  ; v4: remove installed guide resources (core copy) and leftover install-time signal/guide temp folders.
  ; (The currently running uninstall guide's own temp copy is removed by KokomiGuide.exe after it exits.)
  ; v10: remove the extracted local TTS runtime (~9 GB); user models live in %USERPROFILE%\.kokomi\tts and are kept
  RMDir /r "$INSTDIR\resources\tts"
  RMDir /r "$INSTDIR\guide"
  RMDir /r "$TEMP\KokomiSignals"
  RMDir /r "$TEMP\KokomiGuide"
  ; leftover temporary copies of the uninstall guide
  Delete "$TEMP\KokomiUninstallGuide-*.exe"
  Delete "$TEMP\KokomiGuide.log"
!macroend
