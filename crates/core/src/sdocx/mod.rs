//! Leitor do `.sdocx`, a nota que o Samsung Notes exporta.
//!
//! O formato não é documentado pela Samsung. A estrutura geral e a conta dos deslocamentos vieram de
//! <https://github.com/bxff/samsung-notes-format> (MIT); o resto (pressão, tempo, cor ausente, nomes
//! das canetas, páginas de PDF, tamanhos variáveis) foi medido em notas reais. O código é próprio.
//!
//! É um ZIP com:
//! - `note.note`: dados da nota. Daqui só sai a tabela de textos, com os nomes das canetas;
//! - `pageIdInfo.dat`: a ordem das folhas;
//! - `<uuid>.page`: uma folha (`pagina.rs`);
//! - `media/mediaInfo.dat` e `media/*`: PDFs, imagens e áudio.
//!
//! Traço que não se deixa ler não derruba a nota: entra na conta de `Fora`, para a interface avisar.

mod leitor;
mod pagina;
#[cfg(test)]
pub(crate) mod teste;

use crate::error::{Error, Result};
use leitor::Leitor;
use pagina::Nomes;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Cursor, Read};

pub use pagina::luz;

/// Teto de um arquivo descompactado e da soma deles: um ZIP malicioso não esgota a memória.
const ARQUIVO_MAX: u64 = 1 << 30;
const TOTAL_MAX: u64 = 2 << 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caneta {
    Tinteiro,
    Esfera,
    Lapis,
    Marca,
}

impl Caneta {
    /// A mais parecida com a do Samsung Notes (o nome é o da classe, como
    /// `com.samsung.android.sdk.pen.pen.preload.FountainPen`).
    fn de(nome: &str, opacidade: f32) -> Self {
        let nome = nome.rsplit('.').next().unwrap_or(nome);
        let tem = |partes: &[&str]| partes.iter().any(|p| nome.contains(p));
        if tem(&["Pencil", "Crayon"]) {
            Self::Lapis
        } else if tem(&["Highlighter", "Marker"]) || opacidade < 0.75 {
            Self::Marca
        } else if tem(&["InkPen", "Ball"]) {
            Self::Esfera
        } else {
            Self::Tinteiro
        }
    }
}

pub struct Traco {
    pub caneta: Caneta,
    /// Vermelho, verde e azul.
    pub cor: [u8; 3],
    pub opacidade: f32,
    /// Nominal, na unidade da folha.
    pub largura: f32,
    /// x, y (unidade da folha), pressão de 0 a 1 e tempo em ms.
    pub pontos: Vec<[f64; 4]>,
}

/// Uma página de PDF por baixo de um pedaço da folha. Na rolagem contínua, uma folha só tem todas.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Parte {
    /// Posição em `Nota::pdfs`.
    pub pdf: u32,
    pub pagina: u32,
    /// x0, y0, x1, y1 na unidade da folha.
    pub area: [f64; 4],
}

/// O desenho impresso na folha.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Modelo {
    Liso,
    Pautado,
    /// Existe, mas não sabemos desenhar.
    Outro,
}

pub struct Folha {
    pub largura: f64,
    pub altura: f64,
    pub escura: bool,
    pub modelo: Modelo,
    pub partes: Vec<Parte>,
    pub tracos: Vec<Traco>,
}

/// O que existia na nota e não veio.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Fora {
    /// Imagens, caixas de texto e outros objetos que não são tinta.
    pub objetos: u32,
    pub tracos: u32,
    pub folhas: u32,
    pub pdfs: u32,
    /// Folhas com um modelo que o Fullpen não tem: vieram lisas.
    pub modelos: u32,
}

pub struct Nota {
    pub folhas: Vec<Folha>,
    pub pdfs: Vec<Vec<u8>>,
    pub fora: Fora,
}

fn invalido(e: impl std::fmt::Display) -> Error {
    Error::Invalid(format!("sdocx: {e}"))
}

struct Pacote<'a> {
    zip: zip::ZipArchive<Cursor<&'a [u8]>>,
    /// Nome sem a pasta, para a posição no ZIP.
    nomes: HashMap<String, usize>,
    /// Os `.page`, na ordem do ZIP.
    folhas: Vec<String>,
    resta: u64,
}

impl<'a> Pacote<'a> {
    fn abrir(bytes: &'a [u8]) -> Result<Self> {
        let zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(invalido)?;
        let mut nomes = HashMap::new();
        let mut folhas = Vec::new();
        for i in 0..zip.len() {
            let Some(Ok(caminho)) = zip.name_for_index(i) else {
                continue;
            };
            let nome = caminho.rsplit(['/', '\\']).next().unwrap_or(&caminho);
            if nome.ends_with(".page") {
                folhas.push(nome.to_string());
            }
            nomes.insert(nome.to_string(), i);
        }
        Ok(Self {
            zip,
            nomes,
            folhas,
            resta: TOTAL_MAX,
        })
    }

    /// `None`: não está no pacote.
    fn ler(&mut self, nome: &str) -> Result<Option<Vec<u8>>> {
        let Some(&i) = self.nomes.get(nome) else {
            return Ok(None);
        };
        let teto = self.resta.min(ARQUIVO_MAX);
        let mut out = Vec::new();
        self.zip
            .by_index(i)
            .map_err(invalido)?
            .take(teto + 1)
            .read_to_end(&mut out)
            .map_err(invalido)?;
        let n = out.len() as u64;
        if n > teto {
            return Err(invalido("conteúdo grande demais"));
        }
        self.resta -= n;
        Ok(Some(out))
    }
}

/// 32 bytes de resumo | u16 quantas | cada uma: texto com a id, 32 bytes de resumo.
fn ordem(b: &[u8]) -> Option<Vec<String>> {
    let mut l = Leitor::em(b, 32);
    (0..l.u16()?)
        .map(|_| {
            let id = l.texto()?;
            l.bytes(32)?;
            Some(format!("{id}.page"))
        })
        .collect()
}

/// u32 versão | u16 quantas | cada uma: u32 tamanho, u32 id, texto com o nome do arquivo, ...
fn midias(b: &[u8]) -> Option<HashMap<u32, String>> {
    let mut l = Leitor::em(b, 4);
    (0..l.u16()?)
        .map(|_| {
            let tam = l.tamanho()?;
            let mut item = Leitor::em(l.bytes(tam)?, 0);
            Some((item.u32()?, item.texto()?))
        })
        .collect()
}

/// A tabela de textos do `note.note`: u32 tamanho | u16 quantos | cada um: u32 id, texto. A posição
/// dela varia com o que há na nota; achamos o nome de uma caneta e recuamos até um começo cujo
/// tamanho e contagem fechem certinho.
fn nomes(b: &[u8]) -> Nomes {
    const RECUO: usize = 4096;
    let marca: Vec<u8> = "com.samsung.android.sdk.pen.pen"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    let tabela = |p: usize| -> Option<Nomes> {
        let mut l = Leitor::em(b, p);
        let tam = l.tamanho()?;
        let ini = l.posicao();
        let n = l.u16()?;
        let mut t = Nomes::new();
        for _ in 0..n {
            let id = l.u32()?;
            t.insert(id, l.texto()?);
        }
        (n > 0 && l.posicao() == ini.checked_add(tam)?).then_some(t)
    };
    b.windows(marca.len())
        .enumerate()
        .filter(|(_, j)| *j == marca)
        .find_map(|(m, _)| {
            (m.saturating_sub(RECUO)..m)
                .filter_map(tabela)
                .find(|t| t.values().any(|v| v.contains(".sdk.pen.")))
        })
        .unwrap_or_default()
}

pub fn ler(bytes: &[u8]) -> Result<Nota> {
    let mut pac = Pacote::abrir(bytes)?;
    let nota = pac
        .ler("note.note")?
        .ok_or_else(|| invalido("falta note.note"))?;
    let nomes = nomes(&nota);
    let lista = pac
        .ler("pageIdInfo.dat")?
        .and_then(|b| ordem(&b))
        .unwrap_or_else(|| pac.folhas.clone());
    let midias = pac
        .ler("mediaInfo.dat")?
        .and_then(|b| midias(&b))
        .unwrap_or_default();

    let mut fora = Fora::default();
    let mut folhas = Vec::new();
    for nome in &lista {
        let Some(b) = pac.ler(nome)? else {
            fora.folhas += 1;
            continue;
        };
        let Some(c) = pagina::cabecalho(&b) else {
            fora.folhas += 1;
            continue;
        };
        let mut tracos = Vec::new();
        if pagina::tracos(&b, &nomes, &mut tracos, &mut fora).is_none() {
            fora.folhas += 1; // veio pela metade
        }
        if c.modelo == Modelo::Outro {
            fora.modelos += 1;
        }
        folhas.push(Folha {
            largura: c.largura,
            altura: c.altura,
            escura: c.escura,
            modelo: c.modelo,
            partes: c.partes,
            tracos,
        });
    }
    if folhas.is_empty() {
        return Err(invalido("nenhuma folha legível"));
    }

    // troca a id da mídia pela posição em `pdfs`; o PDF que falta deixa a folha em branco
    let mut pdfs = Vec::new();
    let mut achados: HashMap<u32, Option<u32>> = HashMap::new();
    for p in folhas.iter().flat_map(|f| &f.partes) {
        if achados.contains_key(&p.pdf) {
            continue;
        }
        let pdf = match midias.get(&p.pdf) {
            Some(nome) => pac.ler(nome)?,
            None => None,
        };
        let i = u32::try_from(pdfs.len()).ok();
        achados.insert(
            p.pdf,
            pdf.and_then(|b| {
                pdfs.push(b);
                i
            }),
        );
    }
    fora.pdfs = u32::try_from(achados.values().filter(|v| v.is_none()).count()).unwrap_or(u32::MAX);
    for f in &mut folhas {
        f.partes.retain_mut(|p| match achados.get(&p.pdf) {
            Some(Some(i)) => {
                p.pdf = *i;
                true
            }
            _ => false,
        });
    }
    Ok(Nota { folhas, pdfs, fora })
}
