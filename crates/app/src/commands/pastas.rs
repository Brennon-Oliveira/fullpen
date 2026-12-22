// Comandos IPC das pastas da biblioteca. Todos devolvem a arrumação inteira, já como ficou.

use super::cadernos::nos_arquivos;
use crate::error::IpcResult;
use crate::util::parse_id;
use app_core::pastas::{self as nucleo, Pastas};
use tauri::AppHandle;
use uuid::Uuid;

fn talvez(id: Option<String>) -> IpcResult<Option<Uuid>> {
    id.as_deref().map(parse_id).transpose()
}

#[tauri::command]
pub async fn pastas_ler(app: AppHandle) -> IpcResult<Pastas> {
    nos_arquivos(app, nucleo::ler).await
}

#[tauri::command]
pub async fn pasta_criar(app: AppHandle, nome: String, mae: Option<String>) -> IpcResult<Pastas> {
    let mae = talvez(mae)?;
    nos_arquivos(app, move |s| nucleo::criar(s, &nome, mae)).await
}

#[tauri::command]
pub async fn pasta_renomear(app: AppHandle, id: String, nome: String) -> IpcResult<Pastas> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::renomear(s, id, &nome)).await
}

/// O que havia nela passa para a de cima.
#[tauri::command]
pub async fn pasta_excluir(app: AppHandle, id: String) -> IpcResult<Pastas> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::excluir(s, id)).await
}

#[tauri::command]
pub async fn pasta_mover(app: AppHandle, id: String, mae: Option<String>) -> IpcResult<Pastas> {
    let (id, mae) = (parse_id(&id)?, talvez(mae)?);
    nos_arquivos(app, move |s| nucleo::mover(s, id, mae)).await
}

/// Põe o caderno na pasta. Sem pasta, volta para a raiz.
#[tauri::command]
pub async fn caderno_guardar(
    app: AppHandle,
    id: String,
    pasta: Option<String>,
) -> IpcResult<Pastas> {
    let (id, pasta) = (parse_id(&id)?, talvez(pasta)?);
    nos_arquivos(app, move |s| nucleo::guardar(s, id, pasta)).await
}
