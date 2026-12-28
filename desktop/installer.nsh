; MKW Music Windows installer customizations (electron-builder NSIS).
; Pin setup to the current Windows user: no machine-wide registry writes or UAC prompt.
; The two spellings cover the customInstallMode macro guard in electron-builder v26
; and the corrected guard in newer v27 templates.
!macro customInstallmode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The assisted installer starts with a short, localized welcome page.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Добро пожаловать в MKW Music"
  !define MUI_WELCOMEPAGE_TEXT "Этот мастер установит MKW Music для Windows в профиль текущего пользователя.$\r$\n$\r$\nПосле установки можно сразу открыть приложение. Ваши настройки и данные сохраняются при обновлении."
  !insertmacro MUI_PAGE_WELCOME
!macroend
