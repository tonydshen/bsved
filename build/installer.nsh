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
