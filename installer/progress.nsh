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
