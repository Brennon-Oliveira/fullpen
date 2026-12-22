// Comando IPC da fila de caminhos da instância única.

use crate::error::IpcResult;
use crate::instancia_unica::OpenPaths;
use std::path::PathBuf;
use tauri::State;

/// Entrega (e esvazia) os caminhos pedidos pelo sistema que a janela principal ainda não abriu.
#[tauri::command]
pub fn take_open_paths(queue: State<OpenPaths>) -> IpcResult<Vec<PathBuf>> {
    queue.take()
}
