// Comandos IPC dos cadernos. Finos: convertem o que veio da interface, chamam o núcleo
// (`app_core::cadernos`) e devolvem `IpcResult`.
//
// Todos rodam fora da thread da UI (`em_segundo_plano`): escrever à mão grava várias vezes por
// segundo, e um disco lento não pode segurar a janela. `ARQUIVOS` serializa o que toca as pastas;
// o PDF não passa por ela, para um bloco demorado não atrasar a tinta.
//
// Tinta, miniatura e blocos de PDF atravessam a ponte em binário (`Request` e `Response`), sem JSON.

use crate::error::{IpcError, IpcResult};
use crate::lock::lock;
use crate::pdf::{Documento, Pdfs, Recorte};
use crate::state::AppState;
use crate::util::parse_id;
use app_core::Store;
use app_core::cadernos::{self as nucleo, Caderno, Papel, Vista};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

static ARQUIVOS: Mutex<()> = Mutex::new(());

/// Evento para a janela que já mostra um caderno: ative a aba dele (o dado é a id do caderno).
pub const EVENTO_ATIVAR: &str = "caderno-ativar";

pub fn agora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

async fn em_segundo_plano<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&AppHandle) -> IpcResult<T> + Send + 'static,
) -> IpcResult<T> {
    tauri::async_runtime::spawn_blocking(move || f(&app))
        .await
        .map_err(IpcError::internal)?
}

/// O mesmo, com a trava dos arquivos e o `Store` à mão.
async fn nos_arquivos<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&Store) -> app_core::Result<T> + Send + 'static,
) -> IpcResult<T> {
    em_segundo_plano(app, move |app| {
        let _guarda = lock(&ARQUIVOS)?;
        Ok(f(&app.state::<AppState>().store)?)
    })
    .await
}

/// Corpo binário com a id do caderno (16 bytes) na frente. Se o WebView cair no transporte de
/// reserva do Tauri, os mesmos bytes chegam como lista de números.
fn id_e_corpo(body: &InvokeBody) -> IpcResult<(Uuid, Vec<u8>)> {
    let bytes = match body {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(IpcError::invalid)?,
    };
    let (id, corpo) = bytes
        .split_first_chunk::<16>()
        .ok_or_else(|| IpcError::invalid("falta a id do caderno"))?;
    Ok((Uuid::from_bytes(*id), corpo.to_vec()))
}

#[tauri::command]
pub async fn cadernos_listar(app: AppHandle) -> IpcResult<Vec<Caderno>> {
    nos_arquivos(app, nucleo::listar).await
}

#[tauri::command]
pub async fn caderno_criar(app: AppHandle, titulo: String) -> IpcResult<Caderno> {
    nos_arquivos(app, move |s| nucleo::criar(s, &titulo, agora_ms())).await
}

#[tauri::command]
pub async fn caderno_ler(app: AppHandle, id: String) -> IpcResult<Caderno> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::ler(s, id)).await
}

#[tauri::command]
pub async fn caderno_renomear(app: AppHandle, id: String, titulo: String) -> IpcResult<Caderno> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::renomear(s, id, &titulo, agora_ms())).await
}

#[tauri::command]
pub async fn caderno_papel(app: AppHandle, id: String, papel: Papel) -> IpcResult<()> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| {
        nucleo::definir_papel(s, id, papel, agora_ms())
    })
    .await
}

#[tauri::command]
pub async fn caderno_vista(app: AppHandle, id: String, vista: Vista) -> IpcResult<()> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::definir_vista(s, id, vista)).await
}

/// Manda o caderno para a lixeira.
#[tauri::command]
pub async fn caderno_excluir(app: AppHandle, pdfs: State<'_, Pdfs>, id: String) -> IpcResult<()> {
    let id = parse_id(&id)?;
    pdfs.esquecer(id)?;
    nos_arquivos(app, move |s| nucleo::excluir(s, id, agora_ms())).await
}

#[tauri::command]
pub async fn caderno_restaurar(app: AppHandle, id: String) -> IpcResult<Caderno> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::restaurar(s, id)).await
}

/// Caderno que anota este PDF: o que já existe para o mesmo conteúdo, ou um novo com uma cópia.
fn abrir_pdf_em(store: &Store, caminho: &Path) -> IpcResult<Caderno> {
    let bytes = std::fs::read(caminho).map_err(|e| IpcError::io(caminho, e))?;
    {
        let _guarda = lock(&ARQUIVOS)?;
        if let Some(c) = nucleo::achar_por_origem(store, nucleo::origem_de(&bytes))? {
            return Ok(c);
        }
    }
    let paginas = Documento::abrir(&bytes)?.paginas()?;
    let titulo: String = caminho
        .file_stem()
        .map(|t| {
            t.to_string_lossy()
                .chars()
                .take(nucleo::TITULO_MAX)
                .collect()
        })
        .unwrap_or_default();
    let _guarda = lock(&ARQUIVOS)?;
    Ok(nucleo::criar_com_pdf(
        store,
        &titulo,
        &bytes,
        paginas,
        agora_ms(),
    )?)
}

#[tauri::command]
pub async fn caderno_abrir_pdf(app: AppHandle, caminho: String) -> IpcResult<Caderno> {
    em_segundo_plano(app, move |app| {
        abrir_pdf_em(&app.state::<AppState>().store, &PathBuf::from(caminho))
    })
    .await
}

/// Janela do sistema para escolher PDFs. Cancelar devolve lista vazia.
#[tauri::command]
pub async fn escolher_pdfs(app: AppHandle, window: WebviewWindow) -> IpcResult<Vec<String>> {
    em_segundo_plano(app, move |app| {
        let escolhidos = app
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("PDF", &["pdf"])
            .blocking_pick_files()
            .unwrap_or_default();
        Ok(escolhidos
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned())
            .collect())
    })
    .await
}

/// Se outra janela já mostra o caderno, traz ela à frente na aba certa e devolve `true`. Duas
/// abas com o mesmo caderno gravariam por cima uma da outra.
#[tauri::command]
pub async fn caderno_focar(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
    id: String,
) -> IpcResult<bool> {
    parse_id(&id)?;
    let dona = state.with_session(|s| {
        s.workspace
            .items
            .iter()
            .find(|i| {
                i.window != window.label()
                    && i.extra.get("caderno").and_then(|c| c.as_str()) == Some(id.as_str())
            })
            .map(|i| i.window.clone())
    })?;
    let Some(w) = dona.and_then(|l| app.get_webview_window(&l)) else {
        return Ok(false);
    };
    app.emit_to(w.label(), EVENTO_ATIVAR, id)
        .map_err(IpcError::internal)?;
    let _ = w.unminimize();
    let _ = w.set_focus();
    Ok(true)
}

#[tauri::command]
pub async fn tinta_ler(app: AppHandle, id: String) -> IpcResult<Response> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::ler_tinta(s, id))
        .await
        .map(Response::new)
}

/// Corpo binário: id do caderno (16 bytes) e o lote (formato em `app_core::tinta`).
#[tauri::command]
pub async fn tinta_gravar(app: AppHandle, request: Request<'_>) -> IpcResult<()> {
    let (id, lote) = id_e_corpo(request.body())?;
    nos_arquivos(app, move |s| nucleo::acrescentar_tinta(s, id, &lote)).await
}

#[tauri::command]
pub async fn miniatura_ler(app: AppHandle, id: String) -> IpcResult<Response> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::ler_miniatura(s, id))
        .await
        .map(Response::new)
}

/// Corpo binário: id do caderno (16 bytes) e a imagem.
#[tauri::command]
pub async fn miniatura_gravar(app: AppHandle, request: Request<'_>) -> IpcResult<()> {
    let (id, imagem) = id_e_corpo(request.body())?;
    nos_arquivos(app, move |s| nucleo::gravar_miniatura(s, id, &imagem)).await
}

/// Um pedaço de uma página do PDF, em BMP.
#[tauri::command]
pub async fn pdf_bloco(
    app: AppHandle,
    id: String,
    pagina: u32,
    recorte: Recorte,
) -> IpcResult<Response> {
    let id = parse_id(&id)?;
    em_segundo_plano(app, move |app| {
        let caminho = nucleo::caminho_pdf(&app.state::<AppState>().store, id);
        app.state::<Pdfs>()
            .bloco(id, &caminho, pagina, recorte)
            .map(Response::new)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separa_a_id_do_corpo_nos_dois_transportes() {
        let id = Uuid::new_v4();
        let mut b = id.as_bytes().to_vec();
        b.extend([1, 2, 3]);
        let json = InvokeBody::Json(serde_json::json!(b));
        assert_eq!(
            id_e_corpo(&InvokeBody::Raw(b)).unwrap(),
            (id, vec![1, 2, 3])
        );
        assert_eq!(id_e_corpo(&json).unwrap(), (id, vec![1, 2, 3]));
        assert!(id_e_corpo(&InvokeBody::Raw(vec![0; 15])).is_err());
    }

    #[test]
    fn pdf_que_nao_abre_nao_deixa_caderno() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x.pdf");
        std::fs::write(&p, "nada").unwrap();
        let store = Store::open(d.path().join("dados"));
        assert!(abrir_pdf_em(&store, &p).is_err());
        assert!(nucleo::listar(&store).unwrap().is_empty());
    }
}
