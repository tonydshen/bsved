; Extra installer page: lets the user choose (or create) their Projects folder.
; The choice is written to %APPDATA%\Blue Sky Video Editor\projects-folder.txt, which the app reads.
!include nsDialogs.nsh
!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER   ; the uninstaller pass never shows these pages (unreferenced functions are errors there)
Var BsvedProjDir
Var BsvedProjEdit

Function BsvedProjectsPage
  ${If} $BsvedProjDir == ""
    StrCpy $BsvedProjDir "$DOCUMENTS\Blue Sky Video Editor\Projects"
  ${EndIf}
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 36u "Choose the folder where your video projects will be kept. Your projects are small files; your videos stay wherever they are now.$\r$\n$\r$\nThe folder is created if it does not exist. You can change it later inside the app."
  Pop $0
  ${NSD_CreateText} 0 52u 78% 12u "$BsvedProjDir"
  Pop $BsvedProjEdit
  ${NSD_CreateButton} 80% 51u 20% 14u "Browse..."
  Pop $0
  ${NSD_OnClick} $0 BsvedBrowse
  nsDialogs::Show
FunctionEnd

Function BsvedBrowse
  nsDialogs::SelectFolderDialog "Choose your Projects folder" "$BsvedProjDir"
  Pop $0
  ${If} $0 != error
    StrCpy $BsvedProjDir $0
    ${NSD_SetText} $BsvedProjEdit $0
  ${EndIf}
FunctionEnd

Function BsvedProjectsLeave
  ${NSD_GetText} $BsvedProjEdit $BsvedProjDir
  ${If} $BsvedProjDir == ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "Please choose a folder."
    Abort
  ${EndIf}
FunctionEnd

!endif

; ---------------------------------------------------------------------------
; Clean install folder.
; Runs right before the files are copied (hooked in through customUnInstallCheck below):
;  - the folder does not exist, or is empty      -> nothing to do;
;  - it holds a previous Blue Sky Video Editor    -> it is removed and recreated, so no stale files of an
;    (our .exe is in it)                             old version are left behind;
;  - it holds anything else                       -> NEVER deleted: Blue Sky Video Editor goes into a
;                                                    subfolder of it instead, and the user is told.
; Projects, sign-in and the preview cache live outside this folder, so they are untouched.
; ---------------------------------------------------------------------------
!ifndef BUILD_UNINSTALLER
Function BsvedPrepareInstDir
  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    Return
  ${EndIf}
  ; A drive root or a very short path is never wiped.
  StrLen $0 $INSTDIR
  ${If} $0 < 4
    Return
  ${EndIf}

  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    DetailPrint "Removing the previous installation in $INSTDIR"
    SetOutPath $TEMP                      ; leave the folder so it can be removed
    RMDir /r "$INSTDIR"
    ClearErrors
    CreateDirectory "$INSTDIR"
    SetOutPath $INSTDIR
    Return
  ${EndIf}

  ; Not ours: is there anything in it at all?
  StrCpy $2 ""
  FindFirst $0 $1 "$INSTDIR\*.*"
  bsvedScan:
    StrCmp $1 "" bsvedScanDone
    StrCmp $1 "." bsvedNext
    StrCmp $1 ".." bsvedNext
    StrCpy $2 "found"
    Goto bsvedScanDone
  bsvedNext:
    FindNext $0 $1
    Goto bsvedScan
  bsvedScanDone:
  FindClose $0

  ${If} $2 == "found"
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONINFORMATION "The folder$\r$\n$INSTDIR$\r$\nalready contains other files, which will not be touched.$\r$\n$\r$\nBlue Sky Video Editor will be installed in its own subfolder:$\r$\n$INSTDIR\${APP_FILENAME}"
    ${EndIf}
    StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ; (that subfolder may itself be a previous install of ours)
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      SetOutPath $TEMP
      RMDir /r "$INSTDIR"
      ClearErrors
      CreateDirectory "$INSTDIR"
      SetOutPath $INSTDIR
    ${EndIf}
  ${EndIf}
FunctionEnd

; electron-builder calls this after it has run the old uninstaller (and, when this macro exists, INSTEAD of its
; own result check, so that check is repeated here) and just before the new files are copied.
!macro customUnInstallCheck
  IfErrors bsvedUninstDone 0
  ${If} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
    SetErrorLevel 2
    Quit
  ${EndIf}
  Call BsvedPrepareInstDir
  bsvedUninstDone:
!macroend

; ---------------------------------------------------------------------------
; Finish page: "Run Blue Sky Video Editor" (ticked by default).
; Starts the program itself, as the normal user (the installer runs elevated), instead of through the
; Start-menu shortcut, so it opens even when that shortcut is missing or slow to appear.
; ---------------------------------------------------------------------------
!macro customFinishPage
  !ifndef HIDE_RUN_AFTER_FINISH
    Function BsvedStartApp
      SetOutPath $INSTDIR
      ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" ""
      ${If} $0 != "ok"
        Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'   ; last resort: start it as the installer's own user
      ${EndIf}
    FunctionEnd
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION "BsvedStartApp"
  !endif
  !insertmacro MUI_PAGE_FINISH
!macroend
!endif

!macro customPageAfterChangeDir
  Page custom BsvedProjectsPage BsvedProjectsLeave
!macroend

!macro customInstall
  ${If} $BsvedProjDir == ""   ; silent install (/S): use the default
    StrCpy $BsvedProjDir "$DOCUMENTS\Blue Sky Video Editor\Projects"
  ${EndIf}
  ReadEnvStr $1 APPDATA
  CreateDirectory "$BsvedProjDir"
  CreateDirectory "$1\Blue Sky Video Editor"
  Delete "$1\Blue Sky Video Editor\projects-folder.txt"
  FileOpen $2 "$1\Blue Sky Video Editor\projects-folder.txt" w
  FileWriteUTF16LE /BOM $2 "$BsvedProjDir"
  FileClose $2
!macroend
