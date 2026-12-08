; NSIS searches its working directory before include directories. Select our
; generated installer.nsh while retaining electron-builder's standard lifecycle.
!addincludedir "${__FILEDIR__}\..\node_modules\app-builder-lib\templates\nsis"
!ifndef PULCHRA_INSTALLER_DIRECTORY
  !define PULCHRA_INSTALLER_DIRECTORY "${__FILEDIR__}\..\.package-work\installer"
!endif
!macro customHeader
  !cd "${PULCHRA_INSTALLER_DIRECTORY}"
!macroend
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro PulchraBrowserAccessOption
  ${GetParameters} $0
  StrCpy $1 "Preserve"
  ClearErrors
  ${GetOptions} $0 "--enable-browser-access" $2
  ${IfNot} ${Errors}
    StrCpy $1 "Enable"
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "--disable-browser-access" $2
  ${IfNot} ${Errors}
    StrCpy $1 "Disable"
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro PulchraBrowserAccessOption
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\browser-access\setup.ps1" -Action Install -Executable "$INSTDIR\Pulchra Desktop.exe" -BrowserAccess $1'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "Windows could not configure Pulchra browser access. Review the installation log and retry."
    SetErrorLevel 1
    Abort
  ${EndIf}
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Pulchra Background Host"
  !insertmacro PulchraProgress 0 "Configuring Windows options"
  ${IfNot} ${isUpdated}
    ${If} ${isNoDesktopShortcut}
      Delete "$newDesktopLink"
    ${Else}
      !insertmacro addDesktopLink "false"
    ${EndIf}
  ${EndIf}
  ${If} ${isUpdated}
  ${AndIf} ${isForceRun}
    ; The relaunched desktop starts its host as part of normal startup.
    !insertmacro PulchraProgress 100 "Opening Pulchra Desktop"
  ${Else}
    !insertmacro PulchraProgress 0 "Starting background host"
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\browser-access\start-background-host.ps1" -Executable "$INSTDIR\Pulchra Desktop.exe"'
    Pop $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP|MB_OK "Pulchra was installed, but its background host could not start. Review the desktop debug log and retry."
      SetErrorLevel 1
      Abort
    ${EndIf}
    !insertmacro PulchraProgress 100 "Windows configuration complete"
  ${EndIf}
!macroend

!macro customUnInstall
  ${If} ${FileExists} "$INSTDIR\resources\host\host-supervision.ps1"
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\host\host-supervision.ps1" -Action Remove -Binary "$INSTDIR\resources\host\pulchra-host.exe"'
    Pop $0
  ${EndIf}
  ${IfNot} ${isUpdated}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\browser-access\setup.ps1" -Action Remove'
    Pop $0
    ${If} $0 != 0
      IfSilent +2
      MessageBox MB_ICONSTOP|MB_OK "Pulchra browser cleanup failed. Approve local address removal and retry uninstalling."
      SetErrorLevel 1
      Abort
    ${EndIf}
    ${If} $pulchraFullUninstall == "1"
      nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\browser-access\uninstall-data.ps1" -Full'
      Pop $0
      ${If} $0 != 0
        IfSilent +2
        MessageBox MB_ICONSTOP|MB_OK "Pulchra could not remove all local account data. Full uninstall has stopped; retry after closing any programs using Pulchra files."
        SetErrorLevel 1
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
!include "${__FILEDIR__}\uninstall-options.nsh"

!include "${__FILEDIR__}\progress.nsh"
