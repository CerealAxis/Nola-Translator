LangString nolaRuntimeMigrationFailed 1033 "Could not preserve the installed runtimes. The previous installation is still intact."
LangString nolaRuntimeMigrationFailed 2052 "无法保留当前运行组件，旧版本仍可使用。"
!ifdef NOLA_PRELOADED
LangString nolaAudioDriverSkipped 1033 "Nola Translator is installed. VB-Audio VB-CABLE could not be installed. Allow the driver install or install it later in Nola Translator."
LangString nolaAudioDriverSkipped 2052 "Nola Translator 已安装。VB-Audio VB-CABLE 驱动未安装成功，可允许安装驱动或稍后在 Nola Translator 中安装。"
!endif

Function nolaStageBundledRuntimes
  ${If} ${FileExists} "$INSTDIR\resources\llama\llama-server.exe"
  ${OrIf} ${FileExists} "$INSTDIR\resources\engine\Lib\site-packages\crispasr\__init__.py"
  ${OrIf} ${FileExists} "$INSTDIR\resources\engine\Lib\site-packages\onnxruntime\__init__.py"
    Push $0
    InitPluginsDir
    File /oname=$PLUGINSDIR\stage-bundled-runtimes.ps1 "${__FILEDIR__}\..\scripts\stage-bundled-runtimes.ps1"
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\stage-bundled-runtimes.ps1" "$INSTDIR"'
    Pop $0
    ${If} $0 != 0
      MessageBox MB_OK|MB_ICONSTOP "$(nolaRuntimeMigrationFailed)" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
    Pop $0
  ${EndIf}
FunctionEnd


!macro NSIS_HOOK_PREINSTALL
  ${GetFileName} "$INSTDIR" $0
  ${If} $0 != "App"
    StrCpy $INSTDIR "$INSTDIR\App"
  ${EndIf}
  SetOutPath "$INSTDIR"
  Call nolaStageBundledRuntimes
!macroend

!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$INSTDIR\..\Data"
  !ifdef NOLA_PRELOADED
    InitPluginsDir
    File /oname=$PLUGINSDIR\install-vb-cable.ps1 "${NOLA_VBCABLE_SCRIPT}"
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\install-vb-cable.ps1" -Archive "$INSTDIR\runtime-bundle\audio\VBCABLE.zip" -Unattended'
    Pop $0
    ${If} $0 == 3010
      SetRebootFlag true
    ${ElseIf} $0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(nolaAudioDriverSkipped)" /SD IDOK
    ${EndIf}
  !endif
!macroend

; Keep custom data roots intact. Only the bundled Data directory belongs to this install.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} $DeleteAppDataCheckboxState = 1
  ${AndIfNot} ${Silent}
    ${GetFileName} "$INSTDIR" $0
    ${If} $0 == "App"
    ${AndIf} ${FileExists} "$INSTDIR\..\Data\settings.json"
      RMDir /r "$INSTDIR\..\Data"
    ${EndIf}
  ${EndIf}
!macroend
