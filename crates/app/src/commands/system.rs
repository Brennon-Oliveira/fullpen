// Comandos de sistema, sem regra de negócio.

use crate::error::IpcResult;
use crate::util;

/// Abre um link no navegador padrão. Só `http`, `https` e `mailto`.
#[tauri::command]
pub fn open_url(app: tauri::AppHandle, url: String) -> IpcResult<()> {
    util::open_url(&app, &url)
}

/// Versão do app (a de `[workspace.package]`).
#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Diz à interface que este é o build de desenvolvimento (ela mostra a marca "DEV").
#[tauri::command]
pub fn is_dev_build() -> bool {
    crate::dev::DEV_BUILD
}
