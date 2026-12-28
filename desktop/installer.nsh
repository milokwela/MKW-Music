; MKW Music Windows installer customizations (electron-builder NSIS).
; Force installation into the current user's Windows profile.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Add a friendly localized welcome page to the assisted installer.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Добро пожаловать в MKW Music"
  !define MUI_WELCOMEPAGE_TEXT "Этот мастер установит MKW Music для Windows в профиль текущего пользователя.$\r$\n$\r$\nПосле установки можно сразу открыть приложение. Ваши настройки и данные сохраняются при обновлении."
  !insertmacro MUI_PAGE_WELCOME
!macroend
