!ifdef BUILD_UNINSTALLER
  Var pulchraFullUninstall
!endif

; The branded window owns the interactive flow; silent upgrades stay silent.
!macro customUnWelcomePage
!macroend

!macro customUnInit
  StrCpy $pulchraFullUninstall "0"
  ${If} ${isDeleteAppData}
    SetErrorLevel 2
    Quit
  ${EndIf}
  ${IfNot} ${Silent}
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=Pulchra-Uninstall-UI.exe "${PULCHRA_INSTALLER_DIRECTORY}\Pulchra-Uninstall-UI.exe"
    ExecWait '"$PLUGINSDIR\Pulchra-Uninstall-UI.exe" "$EXEPATH" "$INSTDIR"' $0
    SetErrorLevel $0
    Quit
  ${EndIf}
  ${IfNot} ${isUpdated}
    ReadEnvStr $0 "PULCHRA_FULL_UNINSTALL_CONFIRMED"
    ${If} $0 == "1"
      StrCpy $pulchraFullUninstall "1"
    ${EndIf}
  ${EndIf}
!macroend
