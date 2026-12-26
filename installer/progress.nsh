; Append complete UTF-16 records; the wrapper ignores a partial final line.
!macro PulchraProgress percent message
  Push $R8
  Push $R9
  ReadEnvStr $R8 "PULCHRA_SETUP_PROGRESS_FILE"
  ${If} $R8 != ""
    FileOpen $R9 "$R8" a
    FileSeek $R9 0 END
    FileWriteUTF16LE $R9 "${percent}|${message}$\n"
    FileClose $R9
  ${EndIf}
  Pop $R9
  Pop $R8
!macroend

; Preserve a more specific error from PowerShell or UpdateFiles when present.
!macro PulchraFail message
  ReadEnvStr $R8 "PULCHRA_SETUP_ERROR_FILE"
  ${If} $R8 != ""
  ${AndIfNot} ${FileExists} "$R8"
    FileOpen $R9 "$R8" w
    FileWriteUTF16LE /BOM $R9 "${message}"
    FileClose $R9
  ${EndIf}
  SetErrorLevel 1
  Abort
!macroend

!macro PulchraStopHost helper
  ${If} ${FileExists} "$INSTDIR\resources\host\pulchra-host-v2.exe"
    !insertmacro PulchraProgress 0 "Stopping the installed background host"
    InitPluginsDir
    File /oname=$PLUGINSDIR\StopHost.exe "${helper}"
    nsExec::ExecToLog '"$PLUGINSDIR\StopHost.exe" --stop-host "$INSTDIR"'
    Pop $0
    ${If} $0 != 0
      !insertmacro PulchraFail "Could not stop the background host in $INSTDIR (helper code $0). Close Pulchra and retry."
    ${EndIf}
  ${EndIf}
!macroend

!macro PulchraWriteFailure
  ; File doesn't expose its Windows error. Probe the existing file without truncating it.
  System::Call 'kernel32::CreateFileW(w R7, i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r1 ?e'
  Pop $2
  ${If} $1 == -1
  ${AndIf} $2 == 32
    !insertmacro PulchraFail "Another process is using $R7 (Windows error 32). Close it and retry."
  ${ElseIf} $1 == -1
  ${AndIf} $2 == 5
    !insertmacro PulchraFail "Windows denied write access to $R7 (Windows error 5). Check permissions and close any program using this file."
  ${ElseIf} $1 != -1
    System::Call 'kernel32::CloseHandle(p r1)'
  ${EndIf}
  !insertmacro PulchraFail "Could not write $R7. Check available disk space and folder permissions."
!macroend
