// Comandos IPC dos cadernos. Finos: convertem o que veio da interface, chamam o núcleo
// (`app_core::cadernos`) e devolvem `IpcResult`.
//
// Todos rodam fora da thread da UI (`em_segundo_plano`): escrever à mão grava várias vezes por
// segundo, e um disco lento não pode segurar a janela. `ARQUIVOS` serializa o que toca as pastas;
// o PDF não passa por ela, para um bloco demorado não atrasar a tinta.
//
// Tinta, miniatura e blocos de PDF atravessam a ponte em binário (`Request` e `Response`), sem JSON.

use crate::error::{IpcError, IpcResult};
use crate::escrita::{EVENTO_LIDA, Leitor};
use crate::lock::lock;
use crate::pdf::{Documento, Pdfs, Recorte};
use crate::state::AppState;
use crate::util::parse_id;
use app_core::Store;
use app_core::abrir_pacote::{eh_pacote, importar_pacote};
use app_core::cadernos::{self as nucleo, Caderno, Cor, Papel, Tipo, Vista};
use app_core::importar::{importar_nota, titulo_de};
use app_core::sdocx::Fora;
use app_core::textos::{self, Texto};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

pub(crate) static ARQUIVOS: Mutex<()> = Mutex::new(());

/// Evento para a janela que já mostra um caderno: ative a aba dele (o dado é a id do caderno).
pub const EVENTO_ATIVAR: &str = "caderno-ativar";

pub fn agora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

pub(crate) async fn em_segundo_plano<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&AppHandle) -> IpcResult<T> + Send + 'static,
) -> IpcResult<T> {
    tauri::async_runtime::spawn_blocking(move || f(&app))
        .await
        .map_err(IpcError::internal)?
}

/// O mesmo, com a trava dos arquivos e o `Store` à mão.
pub(crate) async fn nos_arquivos<T: Send + 'static>(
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
pub async fn caderno_criar(
    app: AppHandle,
    titulo: String,
    tipo: Tipo,
    papel: Papel,
) -> IpcResult<Caderno> {
    nos_arquivos(app, move |s| {
        nucleo::criar(s, &titulo, tipo, papel, agora_ms())
    })
    .await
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
pub async fn caderno_cor(app: AppHandle, id: String, cor: Cor) -> IpcResult<()> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::definir_cor(s, id, cor, agora_ms())).await
}

#[tauri::command]
pub async fn caderno_lateral(app: AppHandle, id: String, lateral: bool) -> IpcResult<()> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| nucleo::definir_lateral(s, id, lateral)).await
}

/// Grava a lista de folhas: as que nasceram, as que sumiram e a que foi excluída.
#[tauri::command]
pub async fn caderno_folhas(
    app: AppHandle,
    id: String,
    paginas: Vec<nucleo::Pagina>,
) -> IpcResult<Caderno> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| {
        nucleo::definir_folhas(s, id, paginas, agora_ms())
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
    let c = nos_arquivos(app.clone(), move |s| nucleo::restaurar(s, id)).await?;
    app.state::<Leitor>().mexeu(id)?;
    Ok(c)
}

/// O caderno de um arquivo importado e o que não veio com ele.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Importado {
    caderno: Caderno,
    fora: Fora,
}

/// Importa um PDF ou uma nota do Samsung Notes. O tipo sai do conteúdo, não da extensão. O mesmo
/// arquivo outra vez devolve o caderno que já existe.
fn importar_em(store: &Store, caminho: &Path) -> IpcResult<Importado> {
    let bytes = std::fs::read(caminho).map_err(|e| IpcError::io(caminho, e))?;
    // o caderno de outro Fullpen (o da versão do navegador, por exemplo) também é ZIP: o
    // `caderno.json` o distingue da nota do Samsung Notes. Ou ele é aberto aqui, ou é erro: nunca
    // cai no leitor de nota
    let por_nome = caminho
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("fullpen"));
    if por_nome || eh_pacote(&bytes) {
        let _guarda = lock(&ARQUIVOS)?;
        let aberto = importar_pacote(store, &bytes).map_err(|e| match e {
            app_core::Error::Invalid(detail) => IpcError::PackageInvalid { detail },
            e => e.into(),
        })?;
        return Ok(Importado {
            caderno: aberto.caderno,
            fora: Fora::default(),
        });
    }
    {
        let _guarda = lock(&ARQUIVOS)?;
        if let Some(caderno) = nucleo::achar_por_origem(store, nucleo::origem_de(&bytes))? {
            return Ok(Importado {
                caderno,
                fora: Fora::default(),
            });
        }
    }
    let nome = caminho
        .file_stem()
        .map(|t| t.to_string_lossy())
        .unwrap_or_default();
    if bytes.starts_with(b"PK") {
        // o caderno só aparece na lista quando está completo: dispensa a trava
        let r = importar_nota(
            store,
            &titulo_de(&nome),
            &bytes,
            |pdf| Documento::abrir(pdf).and_then(|d| d.paginas()).ok(),
            agora_ms(),
        )
        .map_err(|e| match e {
            app_core::Error::Invalid(detail) => IpcError::NoteInvalid { detail },
            e => e.into(),
        })?;
        return Ok(Importado {
            caderno: r.caderno,
            fora: r.fora,
        });
    }
    // o cabeçalho do PDF pode vir depois de algum lixo, e aí a extensão ajuda
    let pdf = bytes.starts_with(b"%PDF")
        || caminho
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if !pdf {
        return Err(IpcError::UnsupportedFile);
    }
    let paginas = Documento::abrir(&bytes)?.paginas()?;
    let titulo: String = nome.chars().take(nucleo::TITULO_MAX).collect();
    let _guarda = lock(&ARQUIVOS)?;
    Ok(Importado {
        caderno: nucleo::criar_com_pdf(store, &titulo, bytes, paginas, agora_ms())?,
        fora: Fora::default(),
    })
}

#[tauri::command]
pub async fn caderno_importar(app: AppHandle, caminho: String) -> IpcResult<Importado> {
    em_segundo_plano(app, move |app| {
        let r = importar_em(&app.state::<AppState>().store, &PathBuf::from(caminho))?;
        app.state::<Leitor>().mexeu(r.caderno.id)?;
        Ok(r)
    })
    .await
}

/// Janela do sistema para escolher o que importar. `filtro` é o nome do tipo, já no idioma da
/// interface. Cancelar devolve lista vazia.
#[tauri::command]
pub async fn escolher_arquivos(
    app: AppHandle,
    window: WebviewWindow,
    filtro: String,
) -> IpcResult<Vec<String>> {
    em_segundo_plano(app, move |app| {
        let dialogo = app.dialog().file();
        #[cfg(desktop)]
        let dialogo = dialogo.set_parent(&window);
        #[cfg(mobile)]
        let _ = &window;
        let escolhidos = dialogo
            .add_filter(filtro, &["pdf", "sdocx", "fullpen"])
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
    #[cfg(desktop)]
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
    nos_arquivos(app.clone(), move |s| {
        nucleo::acrescentar_tinta(s, id, &lote)
    })
    .await?;
    app.state::<Leitor>().mexeu(id)
}

#[tauri::command]
pub async fn textos_ler(app: AppHandle, id: String) -> IpcResult<Vec<Texto>> {
    let id = parse_id(&id)?;
    nos_arquivos(app, move |s| textos::ler(s, id)).await
}

/// Troca todos os textos digitados do caderno.
#[tauri::command]
pub async fn textos_gravar(app: AppHandle, id: String, textos: Vec<Texto>) -> IpcResult<()> {
    let id = parse_id(&id)?;
    nos_arquivos(app.clone(), move |s| textos::gravar(s, id, textos)).await?;
    // quem tem uma pesquisa aberta a refaz
    let _ = app.emit(EVENTO_LIDA, id.to_string());
    Ok(())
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

/// Um pedaço de uma página de um dos PDFs do caderno, em BMP.
#[tauri::command]
pub async fn pdf_bloco(
    app: AppHandle,
    id: String,
    arquivo: u32,
    pagina: u32,
    recorte: Recorte,
) -> IpcResult<Response> {
    let id = parse_id(&id)?;
    em_segundo_plano(app, move |app| {
        let caminho = nucleo::caminho_pdf(&app.state::<AppState>().store, id, arquivo);
        app.state::<Pdfs>()
            .bloco((id, arquivo), &caminho, pagina, recorte)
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
    fn arquivo_que_nao_abre_tem_codigo_proprio_e_nao_deixa_caderno() {
        let d = tempfile::tempdir().unwrap();
        let store = Store::open(d.path().join("dados"));
        let falha = |nome: &str, conteudo: &[u8]| {
            let p = d.path().join(nome);
            std::fs::write(&p, conteudo).unwrap();
            importar_em(&store, &p).unwrap_err()
        };
        assert!(matches!(
            falha("x.pdf", b"nada"),
            IpcError::PdfInvalid { .. }
        ));
        assert!(matches!(
            falha("x.sdocx", b"PK nada"),
            IpcError::NoteInvalid { .. }
        ));
        assert!(matches!(
            falha("x.fullpen", b"PK nada"),
            IpcError::PackageInvalid { .. }
        ));
        assert_eq!(falha("x.txt", b"nada"), IpcError::UnsupportedFile);
        assert!(nucleo::listar(&store).unwrap().is_empty());
    }
}
