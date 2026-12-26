!macro PulchraUpgrade
ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
ReadRegStr $1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" PulchraPackageManifest
StrCpy $pulchraPlan ""
${If} $0 == $INSTDIR
${AndIf} $1 != ""
${AndIf} ${FileExists} "$INSTDIR\pulchra-install-files.sha256"
  ${StdUtils.HashFile} $2 "SHA2-256" "$INSTDIR\pulchra-install-files.sha256"
  ${If} $2 == $1
    !insertmacro PulchraProgress 0 "Checking installed files"
    File /oname=$PLUGINSDIR\UpdateFiles.exe "${PULCHRA_INSTALLER_DIRECTORY}\UpdateFiles.exe"
    File /oname=$PLUGINSDIR\next-files.txt "${PULCHRA_INSTALLER_DIRECTORY}\pulchra-install-files.sha256"
    ; Until extraction commits the new manifest, an interrupted update needs full repair.
    DeleteRegValue SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" PulchraPackageManifest
    nsExec::ExecToLog '"$PLUGINSDIR\UpdateFiles.exe" "$INSTDIR" "$INSTDIR\pulchra-install-files.sha256" "$PLUGINSDIR\next-files.txt" "$PLUGINSDIR\plan.bin"'
    Pop $0
    ${If} $0 != 0
      !insertmacro PulchraFail "Checking installed files failed (helper code $0)."
    ${EndIf}
    ClearErrors
    FileOpen $pulchraPlan "$PLUGINSDIR\plan.bin" r
    ${If} ${Errors}
      !insertmacro PulchraFail "Could not open the update plan in the temporary folder."
    ${EndIf}
  ${EndIf}
${EndIf}
${If} $pulchraPlan == ""
!insertmacro uninstallOldVersion SHELL_CONTEXT
!insertmacro handleUninstallResult SHELL_CONTEXT
${EndIf}
!macroend
