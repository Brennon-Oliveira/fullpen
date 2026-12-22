// Comandos IPC da escrita à mão: pesquisar nela e convertê-la em texto. As regras estão em
// `app_core::escrita`; quem lê a tinta é `crate::escrita`.

use super::cadernos::{ARQUIVOS, em_segundo_plano};
use crate::error::{IpcError, IpcResult};
use crate::escrita::{Leitor, disponivel, reconhecer};
use crate::lock::lock;
use crate::state::AppState;
use crate::util::parse_id;
use app_core::cadernos;
use app_core::escrita::{Achado, caminhos, texto_de};
use std::collections::HashSet;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, serde::Serialize)]
pub struct Pesquisa {
    achados: Vec<Achado>,
    /// Cadernos cuja escrita ainda está sendo lida: o resultado pode crescer.
    faltam: usize,
    /// Falso: este Windows não reconhece escrita à mão, e só os títulos são pesquisados.
    disponivel: bool,
}

/// Procura nos títulos e na escrita. `id`: num caderno só.
#[tauri::command]
pub async fn escrita_procurar(
    app: AppHandle,
    consulta: String,
    id: Option<String>,
) -> IpcResult<Pesquisa> {
    let id = id.as_deref().map(parse_id).transpose()?;
    em_segundo_plano(app, move |app| {
        let leitor = app.state::<Leitor>();
        let faltam = leitor.faltam(id)?;
        // o índice é gravado por `write_atomic`: dispensa a trava dos arquivos
        let achados = leitor
            .indice()?
            .procurar(&app.state::<AppState>().store, &consulta, id)?;
        Ok(Pesquisa {
            achados,
            faltam,
            disponivel: disponivel(),
        })
    })
    .await
}

/// O texto dos traços `tracos` do caderno. Vazio se não há escrita neles.
#[tauri::command]
pub async fn escrita_converter(app: AppHandle, id: String, tracos: Vec<u32>) -> IpcResult<String> {
    let id = parse_id(&id)?;
    em_segundo_plano(app, move |app| {
        let tinta = {
            let _guarda = lock(&ARQUIVOS)?;
            cadernos::ler_tinta(&app.state::<AppState>().store, id)?
        };
        let quais: HashSet<u32> = tracos.into_iter().collect();
        let mut c = caminhos(&tinta)?;
        c.retain(|t| quais.contains(&t.id));
        if !disponivel() {
            return Err(IpcError::HandwritingUnavailable);
        }
        Ok(texto_de(&reconhecer(&c)?))
    })
    .await
}
