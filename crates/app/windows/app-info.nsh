; Identidade do app para o hook do instalador (`hooks.nsh`, ao lado). Modelo do projeto.
;
;   APP_SIGLA      a sigla do app (a mesma de `app_info.rs`); vira o ProgID `<sigla>.arquivo`
;   APP_DATA_DIR   nome da pasta de dados em %APPDATA% e %LOCALAPPDATA%; TEM de ser igual a
;                  DATA_DIR_NAME de `crates/core/src/app_info.rs`
;   APP_EACH_OPENWITH  uma linha por extensão que ganha "Abrir com" (sem ponto, minúscula).
;                  Extensão que deve ser o programa PADRÃO vai em `bundle.fileAssociations` do
;                  tauri.conf.json (ver a referência do módulo), não aqui.
;
; Sem extensões em "Abrir com": deixe o corpo do macro vazio (o hook continua válido).

!define APP_SIGLA "fullpen"
!define APP_DATA_DIR "fullpen"

!macro APP_EACH_OPENWITH M
  !insertmacro ${M} "pdf"
  !insertmacro ${M} "sdocx"
!macroend
