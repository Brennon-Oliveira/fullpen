//! O caderno em PDF, em vetor: a página original embutida por baixo, o papel, a tinta e o texto.
//!
//! Imagem sai daqui também: quem chama desenha o PDF pronto (`crates/app/src/pdf.rs`). Assim há um
//! caminho só, e PDF e imagem são iguais.
//!
//! `reunir` lê do disco e deve rodar com a trava dos arquivos; `escrever` demora e não precisa dela.

mod letras;
mod tracos;

pub use letras::Fontes;

use crate::cadernos::{self, ALTURA_FOLHA, Caderno, Cor, LARGURA_FOLHA, Pagina, Papel, Tipo};
use crate::error::{Error, IoContext, Result};
use crate::store::Store;
use crate::textos::{self, Texto};
use krilla::Document;
use krilla::color::rgb;
use krilla::configure::{ConfigurationBuilder, PdfVersion};
use krilla::error::KrillaError;
use krilla::geom::{PathBuilder, Rect, Size, Transform};
use krilla::image::Image;
use krilla::metadata::Metadata;
use krilla::page::PageSettings;
use krilla::paint::{Fill, LineCap, Stroke};
use krilla::pdf::{Pdf, PdfDocument};
use krilla::surface::Surface;
use krilla::{Data, SerializeSettings};
use std::collections::BTreeMap;
use std::sync::Arc;
use tracos::Traco;
use uuid::Uuid;

/// x0, y0, x1, y1 no mundo.
type Caixa = [f64; 4];

/// Pontos do PDF (1/72 de polegada) por unidade do mundo (1/96).
const PONTOS: f64 = 0.75;
/// Lado máximo de uma página no PDF, em pontos.
const LADO_MAX: f64 = 14_400.0;
/// Espaço em volta do que foi escrito na tela infinita.
const MARGEM: f64 = 32.0;
/// Até onde uma rolagem cabe numa imagem só.
const IMAGEM_MAX: f64 = 12_000.0;
/// Acima disto o papel de fundo não é desenhado: numa tela infinita enorme, seria só ruído.
const MARCAS_MAX: f64 = 40_000.0;

/// Tudo o que entra na exportação, já fora do disco.
pub struct Material {
    caderno: Caderno,
    tracos: Vec<Traco>,
    textos: Vec<Texto>,
    pdfs: BTreeMap<u32, Arc<Vec<u8>>>,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Opcoes {
    /// Só esta folha, a partir de 0. Sem folhas, não muda nada.
    pub folha: Option<usize>,
    /// A rolagem numa página só, em vez de cortada em A4.
    pub inteira: bool,
}

pub struct Exportado {
    pub pdf: Vec<u8>,
    pub paginas: usize,
    /// Traços e textos fora de todas as folhas, que não entraram.
    pub fora: usize,
}

/// Desenha a página de um PDF do caderno em PNG: (arquivo, página). Só é chamada se ela não puder
/// ser embutida como está.
pub type Desenhar<'a> = &'a dyn Fn(u32, u32) -> Option<Vec<u8>>;

/// A página que sai: um pedaço do mundo e o que há por baixo dele.
#[derive(Debug, Clone, PartialEq)]
struct Quadro {
    caixa: Caixa,
    /// O conteúdo abaixo disto é da próxima página, mesmo que ainda caiba nesta.
    fim: f64,
    fundo: Fundo,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Fundo {
    Papel(Papel, Pauta),
    Pdf { arquivo: u32, pagina: u32 },
}

/// O espaço entre as linhas do papel e um ponto por onde elas passam.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Pauta {
    passo: f64,
    x: f64,
    y: f64,
}

/// O mesmo de `PASSO_PAPEL` em `ui/src/cadernos/paginas.ts`.
fn passo(papel: Papel) -> f64 {
    match papel {
        Papel::Pautado => 32.0,
        Papel::Quadriculado | Papel::Pontilhado => 24.0,
        Papel::Liso => 1.0,
    }
}

/// O mesmo de `linhasDaFolha` em `ui/src/cadernos/paginas.ts`.
fn pauta_da_folha(papel: Papel, x: f64, y: f64, largura: f64) -> Pauta {
    if papel == Papel::Pautado {
        return Pauta {
            passo: largura * 72.2 / 1600.0,
            x,
            y: y + largura * 44.4 / 1600.0,
        };
    }
    let passo = passo(papel);
    Pauta {
        passo,
        x: x + largura / 2.0,
        y: y + passo / 2.0,
    }
}

fn cruzam(a: &Caixa, b: &Caixa) -> bool {
    a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
}

fn caixa_do_texto(t: &Texto) -> Caixa {
    [t.x, t.y, t.x + t.largura, t.y + t.altura]
}

/// Lê o caderno do disco. Chame com a trava dos arquivos.
pub fn reunir(store: &Store, id: Uuid) -> Result<Material> {
    let caderno = cadernos::ler(store, id)?;
    let mut pdfs = BTreeMap::new();
    for (i, p) in caderno.paginas.iter().enumerate() {
        if let Fundo::Pdf { arquivo, .. } = fundo_da_folha(p, i, Papel::Liso, (0.0, 0.0))
            && let std::collections::btree_map::Entry::Vacant(v) = pdfs.entry(arquivo)
        {
            let path = cadernos::caminho_pdf(store, id, arquivo);
            v.insert(Arc::new(std::fs::read(&path).at(&path)?));
        }
    }
    Ok(Material {
        tracos: tracos::ler(&cadernos::ler_tinta(store, id)?)?,
        textos: textos::ler(store, id)?,
        caderno,
        pdfs,
    })
}

fn fundo_da_folha(p: &Pagina, i: usize, papel: Papel, canto: (f64, f64)) -> Fundo {
    if p.branca {
        let papel = p.papel.unwrap_or(papel);
        return Fundo::Papel(
            papel,
            pauta_da_folha(papel, canto.0, canto.1, f64::from(p.largura)),
        );
    }
    let (arquivo, pagina) = p.fonte.map_or_else(
        || (0, u32::try_from(i).unwrap_or(u32::MAX)),
        |f| (f.arquivo, f.pagina),
    );
    Fundo::Pdf { arquivo, pagina }
}

impl Material {
    /// Sem texto digitado, as fontes não fazem falta.
    pub fn tem_textos(&self) -> bool {
        !self.textos.is_empty()
    }

    /// Os bytes de um dos PDFs do caderno.
    pub fn pdf(&self, arquivo: u32) -> Option<&[u8]> {
        self.pdfs.get(&arquivo).map(|b| b.as_slice())
    }

    fn caixas(&self) -> impl Iterator<Item = Caixa> + '_ {
        let tracos = self.tracos.iter().map(|t| t.caixa);
        tracos.chain(self.textos.iter().map(caixa_do_texto))
    }

    fn quadros(&self, o: Opcoes) -> Vec<Quadro> {
        match self.caderno.tipo {
            Tipo::Folhas if !self.caderno.paginas.is_empty() => self.folhas(o.folha),
            Tipo::Rolagem => self.rolagem(o.inteira),
            _ => vec![self.infinita()],
        }
    }

    fn folhas(&self, so: Option<usize>) -> Vec<Quadro> {
        let c = &self.caderno;
        let mut quadros: Vec<Quadro> = c
            .paginas
            .iter()
            .zip(cadernos::dispor(&c.paginas))
            .enumerate()
            .map(|(i, (p, (x, y)))| {
                let fim = y + f64::from(p.altura);
                Quadro {
                    caixa: [x, y, x + f64::from(p.largura), fim],
                    fim,
                    fundo: fundo_da_folha(p, i, c.papel, (x, y)),
                }
            })
            .collect();
        if let Some(i) = so {
            return quadros.into_iter().skip(i).take(1).collect();
        }
        // as folhas em branco do fim só esperam a próxima linha: não são do caderno
        let vazia = |q: &Quadro| {
            matches!(q.fundo, Fundo::Papel(..)) && !self.caixas().any(|c| cruzam(&c, &q.caixa))
        };
        while quadros.len() > 1 && quadros.last().is_some_and(vazia) {
            quadros.pop();
        }
        quadros
    }

    fn rolagem(&self, inteira: bool) -> Vec<Quadro> {
        let (largura, a4) = (f64::from(LARGURA_FOLHA), f64::from(ALTURA_FOLHA));
        let papel = self.caderno.papel;
        let pauta = pauta_da_folha(papel, -largura / 2.0, 0.0, largura);
        let fim = self.caixas().map(|c| c[3]).fold(0.0, f64::max);
        let altura = match inteira {
            true => (fim + MARGEM).clamp(a4, IMAGEM_MAX),
            false => a4,
        };
        let faixas: Vec<[f64; 2]> = self.caixas().map(|c| [c[1], c[3]]).collect();
        let mut quadros = Vec::new();
        let mut y = 0.0;
        while quadros.is_empty() || y < fim {
            let corte = cortar(&faixas, y, altura);
            quadros.push(Quadro {
                caixa: [-largura / 2.0, y, largura / 2.0, y + altura],
                fim: corte,
                fundo: Fundo::Papel(papel, pauta),
            });
            y = corte;
        }
        quadros
    }

    fn infinita(&self) -> Quadro {
        let c = self
            .caixas()
            .reduce(|a, b| {
                [
                    a[0].min(b[0]),
                    a[1].min(b[1]),
                    a[2].max(b[2]),
                    a[3].max(b[3]),
                ]
            })
            .map_or(
                [0.0, 0.0, f64::from(LARGURA_FOLHA), f64::from(ALTURA_FOLHA)],
                |c| [c[0] - MARGEM, c[1] - MARGEM, c[2] + MARGEM, c[3] + MARGEM],
            );
        let papel = self.caderno.papel;
        let pauta = Pauta {
            passo: passo(papel),
            x: 0.0,
            y: 0.0,
        };
        Quadro {
            caixa: c,
            fim: c[3],
            fundo: Fundo::Papel(papel, pauta),
        }
    }

    /// Sobre PDF o papel é sempre branco, e "seguir o tema" no arquivo é papel claro.
    fn escuro(&self) -> bool {
        self.caderno.cor == Cor::Escura && self.pdfs.is_empty()
    }
}

/// Onde a página que começa em `y` termina: no vão mais baixo entre o que está escrito, para não
/// partir uma linha. Sem vão na parte de baixo, no fim dela.
fn cortar(faixas: &[[f64; 2]], y: f64, altura: f64) -> f64 {
    let limite = y + altura;
    let mut corte = limite;
    loop {
        let sobe = faixas
            .iter()
            .filter(|f| f[0] < corte && f[1] > corte)
            .map(|f| f[0])
            .reduce(f64::min);
        match sobe {
            None => return corte,
            Some(v) if v > y + altura * 0.6 => corte = v,
            Some(_) => return limite,
        }
    }
}

/// O fundo da página que não deu para embutir vira imagem; o resto segue em vetor.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Modo {
    Embutir(PdfVersion),
    Imagem,
}

/// `titulo` vai nas propriedades do arquivo.
pub fn escrever(
    m: &Material,
    o: Opcoes,
    titulo: &str,
    fontes: &Fontes,
    desenhar: Desenhar,
) -> Result<Exportado> {
    let quadros = m.quadros(o);
    if quadros.is_empty() {
        return Err(Error::NotFound("folha".into()));
    }
    let mut falha = String::new();
    // um PDF mais novo que o 1.7 só entra num arquivo 2.0; um que nem assim entra vira imagem
    for modo in [
        Modo::Embutir(PdfVersion::Pdf17),
        Modo::Embutir(PdfVersion::Pdf20),
        Modo::Imagem,
    ] {
        match montar(m, &quadros, modo, titulo, fontes, desenhar)? {
            Ok(pdf) => {
                let fora = match o.folha {
                    Some(_) => 0,
                    None => m
                        .caixas()
                        .filter(|c| !quadros.iter().any(|q| cruzam(c, &q.caixa)))
                        .count(),
                };
                return Ok(Exportado {
                    pdf,
                    paginas: quadros.len(),
                    fora,
                });
            }
            Err(KrillaError::Pdf(..)) => {}
            Err(e) => falha = e.to_string(),
        }
        if !falha.is_empty() {
            break;
        }
    }
    Err(Error::Invalid(format!("PDF não gerado: {falha}")))
}

fn montar(
    m: &Material,
    quadros: &[Quadro],
    modo: Modo,
    titulo: &str,
    fontes: &Fontes,
    desenhar: Desenhar,
) -> Result<std::result::Result<Vec<u8>, KrillaError>> {
    let versao = match modo {
        Modo::Embutir(v) => v,
        Modo::Imagem => PdfVersion::Pdf17,
    };
    let configuration = ConfigurationBuilder::new()
        .with_version(versao)
        .finish()
        .map_err(|e| Error::Invalid(format!("{e:?}")))?;
    let mut doc = Document::new_with(SerializeSettings {
        configuration,
        ..Default::default()
    });
    doc.set_metadata(Metadata::new().title(titulo.to_string()));
    let abertos: BTreeMap<u32, PdfDocument> = match modo {
        Modo::Imagem => BTreeMap::new(),
        Modo::Embutir(_) => m
            .pdfs
            .iter()
            .filter_map(|(i, b)| Some((*i, PdfDocument::new(Arc::new(Pdf::new(b.clone()).ok()?)))))
            .collect(),
    };
    let mut letras = letras::Letras::new(fontes);
    for q in quadros {
        let (w, h) = (q.caixa[2] - q.caixa[0], q.caixa[3] - q.caixa[1]);
        let k = PONTOS.min(LADO_MAX / w.max(h));
        let medidas = PageSettings::from_wh((w * k) as f32, (h * k) as f32)
            .ok_or_else(|| Error::Invalid("tamanho de página inválido".into()))?;
        // antes de abrir a página: a biblioteca não aceita desistir dela no meio
        let fundo = preparar_fundo(q, &abertos, desenhar)?;
        let mut page = doc.start_page_with(medidas);
        let mut s = page.surface();
        s.push_transform(&Transform::from_scale(k as f32, k as f32));
        let escuro = m.escuro();
        pintar_fundo(&mut s, q, escuro, fundo);
        let canto = (q.caixa[0], q.caixa[1]);
        let dentro = |c: &Caixa| cruzam(c, &[q.caixa[0], q.caixa[1], q.caixa[2], q.fim]);
        let daqui: Vec<&Traco> = m.tracos.iter().filter(|t| dentro(&t.caixa)).collect();
        tracos::pintar(&mut s, &daqui, canto, escuro);
        for t in m.textos.iter().filter(|t| dentro(&caixa_do_texto(t))) {
            letras.pintar(&mut s, t, canto, escuro);
        }
        s.pop();
        s.finish();
        page.finish();
    }
    Ok(doc.finish())
}

/// Os tons de `--folha-branca`, `--folha-escura` e as linhas delas em `ui/src/style.css`.
fn tons(escuro: bool) -> (rgb::Color, rgb::Color) {
    if escuro {
        (rgb::Color::new(16, 16, 16), rgb::Color::new(51, 54, 57))
    } else {
        (rgb::Color::white(), rgb::Color::new(204, 213, 222))
    }
}

/// A página de PDF que vai por baixo, pronta para pintar.
enum Original<'a> {
    Nenhum,
    Pagina(&'a PdfDocument, usize),
    Desenho(Image),
}

fn preparar_fundo<'a>(
    q: &Quadro,
    abertos: &'a BTreeMap<u32, PdfDocument>,
    desenhar: Desenhar,
) -> Result<Original<'a>> {
    let Fundo::Pdf { arquivo, pagina } = q.fundo else {
        return Ok(Original::Nenhum);
    };
    if let Some(d) = abertos.get(&arquivo) {
        return Ok(Original::Pagina(d, pagina as usize));
    }
    let png = desenhar(arquivo, pagina)
        .ok_or_else(|| Error::Invalid("página do PDF não desenhada".into()))?;
    Image::from_png(Data::from(png), true)
        .map(Original::Desenho)
        .map_err(Error::Invalid)
}

fn pintar_fundo(s: &mut Surface, q: &Quadro, escuro: bool, original: Original) {
    let (w, h) = (q.caixa[2] - q.caixa[0], q.caixa[3] - q.caixa[1]);
    let (papel, linha) = tons(escuro);
    let mut b = PathBuilder::new();
    if let Some(r) = Rect::from_xywh(0.0, 0.0, w as f32, h as f32) {
        b.push_rect(r);
    }
    if let Some(p) = b.finish() {
        s.set_stroke(None);
        s.set_fill(Some(Fill {
            paint: papel.into(),
            ..Default::default()
        }));
        s.draw_path(&p);
    }
    if let Fundo::Papel(papel, pauta) = q.fundo {
        pintar_linhas(s, papel, pauta, q, linha);
    }
    let Some(tamanho) = Size::from_wh(w as f32, h as f32) else {
        return;
    };
    match original {
        Original::Nenhum => {}
        Original::Pagina(d, i) => s.draw_pdf_page(d, tamanho, i),
        Original::Desenho(img) => s.draw_image(img, tamanho),
    }
}

fn pintar_linhas(s: &mut Surface, papel: Papel, p: Pauta, q: &Quadro, cor: rgb::Color) {
    let (w, h) = (q.caixa[2] - q.caixa[0], q.caixa[3] - q.caixa[1]);
    let marcas = match papel {
        Papel::Liso => return,
        Papel::Pautado => h / p.passo,
        Papel::Quadriculado => (w + h) / p.passo,
        Papel::Pontilhado => (w / p.passo) * (h / p.passo),
    };
    if marcas > MARCAS_MAX {
        return;
    }
    let em = |de: f64, tamanho: f64, passa: f64| {
        let primeira = (passa - de).rem_euclid(p.passo);
        let n = ((tamanho - primeira) / p.passo).floor().max(-1.0) as i64;
        (0..=n).map(move |i| (primeira + i as f64 * p.passo) as f32)
    };
    let mut b = PathBuilder::new();
    let (lw, lh) = (w as f32, h as f32);
    for y in em(q.caixa[1], h, p.y) {
        if papel == Papel::Pontilhado {
            for x in em(q.caixa[0], w, p.x) {
                b.move_to(x, y);
                b.line_to(x + 0.01, y);
            }
        } else {
            b.move_to(0.0, y);
            b.line_to(lw, y);
        }
    }
    if papel == Papel::Quadriculado {
        for x in em(q.caixa[0], w, p.x) {
            b.move_to(x, 0.0);
            b.line_to(x, lh);
        }
    }
    let ponto = papel == Papel::Pontilhado;
    if let Some(path) = b.finish() {
        s.set_fill(None);
        s.set_stroke(Some(Stroke {
            paint: cor.into(),
            width: if ponto { 2.2 } else { 0.8 },
            line_cap: if ponto { LineCap::Round } else { LineCap::Butt },
            ..Default::default()
        }));
        s.draw_path(&path);
    }
}

/// O mesmo de `corNaTela` em `ui/src/cadernos/ferramentas.ts`.
fn cor_no_papel(cor: u32, escuro: bool) -> rgb::Color {
    let c = [(cor >> 16) & 255, (cor >> 8) & 255, cor & 255].map(|v| v as f32);
    let m = if escuro {
        let lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255.0;
        ((0.5 - lum) * 2.6).clamp(0.0, 1.0) * 0.88
    } else {
        0.0
    };
    let [r, g, b] = c.map(|v| (v + (255.0 - v) * m).round() as u8);
    rgb::Color::new(r, g, b)
}

#[cfg(test)]
mod tests;
