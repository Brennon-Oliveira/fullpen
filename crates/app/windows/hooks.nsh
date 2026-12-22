; (o que o original gravava em HKCU vem do hook NSIS dele; aqui é uma versão mínima, sem página
; própria no instalador e sem cópia do template do bundler)
;
; Hook NSIS do Tauri (`bundle.windows.nsis.installerHooks`). Faz três coisas:
;   1. "Abrir com": registra o app para as extensões de `APP_EACH_OPENWITH` (em `app-info.nsh`)
;      SEM torná-lo o programa padrão. Quem define o padrão é `bundle.fileAssociations` do
;      `tauri.conf.json`, que o template do Tauri já grava sozinho.
;   2. Aparece em Configurações > Aplicativos padrão (Capabilities + RegisteredApplications).
;   3. Ao desinstalar, desfaz o item 1 e 2, e, se o usuário marcou "apagar os dados do
;      aplicativo", apaga também a pasta de dados do app (`APP_DATA_DIR`), que o template do Tauri
;      não conhece (ele só apaga as pastas com o identificador do app).
;
; A instalação é por usuário (`installMode: currentUser`): tudo vai para HKCU. Numa instalação
; `perMachine` o item 1 continua valendo só para quem instalou.
;
; Regras do NSIS que importam aqui:
;  - Este arquivo é incluído ANTES de o template definir PRODUCTNAME, MAINBINARYNAME e as
;    variáveis ($UpdateMode, $DeleteAppDataCheckboxState). Por isso elas só aparecem DENTRO dos
;    corpos de macro (expandidos mais tarde), nunca em `!define` de nível superior.
;  - `${__FILEDIR__}` no nível superior é a pasta deste arquivo (dentro de macro seria a do script
;    gerado): é como se acha o `app-info.nsh` ao lado.
;  - Na atualização automática o instalador roda com /UPDATE ($UpdateMode = 1): a integração e as
;    escolhas ficam, nada é desfeito.

!include LogicLib.nsh
!include "${__FILEDIR__}\app-info.nsh"

!define APP_PROGID "${APP_SIGLA}.arquivo"
!define APP_CLASSES "Software\Classes"
!define APP_REGKEY "Software\${APP_SIGLA}"

; ---- gravar -----------------------------------------------------------------

!macro APP_OPENWITH_ONE EXT
  WriteRegStr HKCU "${APP_CLASSES}\.${EXT}\OpenWithProgids" "${APP_PROGID}" ""
  WriteRegStr HKCU "${APP_CLASSES}\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".${EXT}" ""
  WriteRegStr HKCU "${APP_REGKEY}\Capabilities\FileAssociations" ".${EXT}" "${APP_PROGID}"
!macroend

!macro APP_REGISTER
  ; ProgID: como o Windows abre um arquivo "nosso"
  WriteRegStr HKCU "${APP_CLASSES}\${APP_PROGID}" "" "${PRODUCTNAME}"
  WriteRegStr HKCU "${APP_CLASSES}\${APP_PROGID}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  ; sem rótulo no verbo: o Windows mostra "Abrir", no idioma dele
  WriteRegStr HKCU "${APP_CLASSES}\${APP_PROGID}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  ; o programa em si ("Abrir com" mostra este nome)
  WriteRegStr HKCU "${APP_CLASSES}\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr HKCU "${APP_CLASSES}\Applications\${MAINBINARYNAME}.exe\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr HKCU "${APP_CLASSES}\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  ; Configurações > Aplicativos padrão
  WriteRegStr HKCU "${APP_REGKEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr HKCU "${APP_REGKEY}\Capabilities" "ApplicationDescription" "${PRODUCTNAME}"
  WriteRegStr HKCU "Software\RegisteredApplications" "${PRODUCTNAME}" "${APP_REGKEY}\Capabilities"
  !insertmacro APP_EACH_OPENWITH APP_OPENWITH_ONE
!macroend

; ---- desfazer ---------------------------------------------------------------

!macro APP_UNOPENWITH_ONE EXT
  DeleteRegValue HKCU "${APP_CLASSES}\.${EXT}\OpenWithProgids" "${APP_PROGID}"
  ; só apaga a chave se ficou vazia (pode haver valores de outros programas)
  DeleteRegKey /ifnosubkeys /ifnovalues HKCU "${APP_CLASSES}\.${EXT}\OpenWithProgids"
!macroend

!macro APP_UNREGISTER
  !insertmacro APP_EACH_OPENWITH APP_UNOPENWITH_ONE
  DeleteRegKey HKCU "${APP_CLASSES}\${APP_PROGID}"
  DeleteRegKey HKCU "${APP_CLASSES}\Applications\${MAINBINARYNAME}.exe"
  DeleteRegValue HKCU "Software\RegisteredApplications" "${PRODUCTNAME}"
  DeleteRegKey HKCU "${APP_REGKEY}"
!macroend

!macro APP_NOTIFY_SHELL
  ; 0x08000000 = SHCNE_ASSOCCHANGED: o Explorer relê as associações
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; ---- ganchos do Tauri ---------------------------------------------------------

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro APP_REGISTER
  !insertmacro APP_NOTIFY_SHELL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; a atualização reinstala por cima: a integração fica
  ${If} $UpdateMode <> 1
    !insertmacro APP_UNREGISTER
    !insertmacro APP_NOTIFY_SHELL
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; "Apagar os dados do aplicativo" (caixa do desinstalador): o template apaga as pastas com o
  ; identificador; a pasta de dados do app tem o nome derivado da sigla, então é apagada aqui.
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$APPDATA\${APP_DATA_DIR}"
    RmDir /r "$LOCALAPPDATA\${APP_DATA_DIR}"
  ${EndIf}
!macroend
