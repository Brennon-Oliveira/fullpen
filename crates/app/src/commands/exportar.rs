// Comando IPC da exportação em PDF e imagem. O núcleo monta o PDF (`app_core::exportar`); a imagem é
// esse mesmo PDF, desenhado.

use super::cadernos::{ARQUIVOS, em_segundo_plano};
use crate::error::{IpcError, IpcResult};
use crate::imagem;
use crate::lock::lock;
use crate::pdf::Documento;
use crate::state::AppState;
use crate::util::parse_id;
use app_core::exportar::{self as nucleo, Fontes, Opcoes};
use app_core::write_atomic;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// Para a janela que pediu: o destino foi escolhido e o trabalho começou.
pub const EVENTO_EXPORTANDO: &str = "caderno-exportando";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Formato {
    Pdf,
    Png,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Salvo {
    /// Só o nome do arquivo, para mostrar.
    arquivo: String,
    paginas: usize,
    /// Traços e textos fora das folhas, que não entraram.
    fora: usize,
}

/// Pergunta onde salvar e exporta o que está no disco. `nome` é o do caderno, como a interface o
/// mostra, e `filtro`, o do tipo de arquivo. `folha`, a partir de 0: só ela. Cancelar devolve nada.
#[tauri::command]
pub async fn caderno_exportar(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    formato: Formato,
    folha: Option<usize>,
    nome: String,
    filtro: String,
) -> IpcResult<Option<Salvo>> {
    let id = parse_id(&id)?;
    em_segundo_plano(app, move |app| {
        let extensao = match formato {
            Formato::Pdf => "pdf",
            Formato::Png => "png",
        };
        let dialogo = app.dialog().file();
        #[cfg(desktop)]
        let dialogo = dialogo.set_parent(&window);
        let escolhido = dialogo
            .add_filter(filtro, &[extensao])
            .set_file_name(format!("{}.{extensao}", nome_de_arquivo(&nome)))
            .blocking_save_file()
            .and_then(|p| p.into_path().ok());
        let Some(destino) = escolhido else {
            return Ok(None);
        };
        let _ = app.emit_to(window.label(), EVENTO_EXPORTANDO, ());
        let material = {
            let _guarda = lock(&ARQUIVOS)?;
            nucleo::reunir(&app.state::<AppState>().store, id)?
        };
        let opcoes = Opcoes {
            folha,
            inteira: formato == Formato::Png,
        };
        let fontes = if material.tem_textos() {
            fontes_do_sistema(formato)
        } else {
            Fontes::default()
        };
        let desenhar = |arquivo: u32, pagina: u32| {
            let doc = Documento::abrir(material.pdf(arquivo)?).ok()?;
            imagem::png(&doc, pagina).ok()
        };
        let feito = nucleo::escrever(&material, opcoes, &nome, &fontes, &desenhar)?;
        let bytes = match formato {
            Formato::Pdf => feito.pdf,
            Formato::Png => imagem::png(&Documento::abrir(&feito.pdf)?, 0)?,
        };
        write_atomic(&destino, &bytes)?;
        Ok(Some(Salvo {
            arquivo: destino
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            paginas: feito.paginas,
            fora: feito.fora,
        }))
    })
    .await
}

/// As mesmas em que a interface mostra o texto. As que faltarem ficam de fora.
pub(crate) fn fontes_do_sistema(formato: Formato) -> Fontes {
    let pasta = std::env::var_os("WINDIR")
        .map(PathBuf::from)
        .unwrap_or_default()
        .join("Fonts");
    let ler = |nome: &str| std::fs::read(pasta.join(nome)).unwrap_or_default();
    let mut emoji = ler("seguiemj.ttf");
    if formato == Formato::Png {
        cores_chapadas(&mut emoji);
    }
    Fontes {
        normal: ler("segoeui.ttf"),
        negrito: ler("segoeuib.ttf"),
        reservas: vec![emoji, ler("seguisym.ttf"), ler("msyh.ttc")],
    }
}

/// Deixa a fonte de emoji só com as camadas de cor lisa (tabela `COLR` versão 0, que ela também
/// traz). O Windows, que desenha a imagem, escurece os degradês da versão 1.
fn cores_chapadas(fonte: &mut [u8]) {
    let tabelas = fonte
        .get(4..6)
        .map_or(0, |b| u16::from_be_bytes([b[0], b[1]]));
    let onde = (0..usize::from(tabelas))
        .filter_map(|i| fonte.get(12 + 16 * i..28 + 16 * i))
        .find(|t| t.starts_with(b"COLR"))
        .map(|t| u32::from_be_bytes([t[8], t[9], t[10], t[11]]) as usize);
    // versão e quantos desenhos há na 0: sem nenhum, a fonte fica como está
    if let Some(c) = onde.and_then(|o| fonte.get_mut(o..)?.get_mut(..4))
        && c[2..] != [0, 0]
    {
        c[..2].fill(0);
    }
}

/// O nome sem o que o Windows recusa.
fn nome_de_arquivo(nome: &str) -> String {
    let limpo: String = nome
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                ' '
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let limpo = limpo.split_whitespace().collect::<Vec<_>>().join(" ");
    let limpo = limpo.trim_end_matches(['.', ' ']);
    let antes_do_ponto = limpo.split('.').next().unwrap_or_default().to_uppercase();
    let reservado = matches!(antes_do_ponto.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (antes_do_ponto.len() == 4
            && (antes_do_ponto.starts_with("COM") || antes_do_ponto.starts_with("LPT")));
    if limpo.is_empty() || reservado {
        return format!("_{limpo}");
    }
    limpo.to_string()
}

impl From<png::EncodingError> for IpcError {
    fn from(e: png::EncodingError) -> Self {
        Self::internal(e)
    }
}

#[cfg(test)]
mod tests {
    use super::nome_de_arquivo;

    #[test]
    fn o_nome_vira_um_arquivo_que_o_windows_aceita() {
        assert_eq!(
            nome_de_arquivo("Aula 3: derivadas/limites?"),
            "Aula 3 derivadas limites"
        );
        assert_eq!(nome_de_arquivo("Provas 1.º bim..."), "Provas 1.º bim");
        assert_eq!(nome_de_arquivo("con.txt"), "_con.txt");
        assert_eq!(nome_de_arquivo(" ? "), "_");
    }
}
