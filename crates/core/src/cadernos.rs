//! Cadernos: uma pasta por caderno em `<raiz>/cadernos/<id>/`.
//!
//! - `caderno.json`: título, datas, papel, páginas do PDF e a última vista (gravado inteiro, com
//!   `write_atomic`);
//! - `tinta`: o diário de traços (`tinta.rs`);
//! - `textos`: o texto digitado (`textos.rs`);
//! - `documento.pdf`: cópia do PDF anotado, se houver (`documento-2.pdf` em diante quando uma nota
//!   importada usa mais de um). O original nunca é tocado;
//! - `miniatura`: imagem da biblioteca, feita pela interface;
//! - `escrita`: o texto lido da tinta (`escrita.rs`), que pode ser refeito a qualquer hora.
//!
//! Excluir move a pasta para `<raiz>/lixeira/<instante>-<id>`; `esvaziar_lixeira` apaga de vez o que
//! passou do prazo. O relógio nunca é lido aqui: quem chama passa `agora_ms`.
//!
//! Nada aqui trava: quem expõe ao IPC serializa as chamadas (ver `commands/cadernos.rs`).

use crate::atomic::write_atomic;
use crate::error::{Error, IoContext, Result};
use crate::store::Store;
use crate::tinta;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use uuid::Uuid;

/// Versão do `caderno.json`. Some 1 ao mudar o formato e trate a antiga em `ler`.
/// A 2 trouxe `fonte` e `branca` nas páginas; a 1 é lida como está (os dois ausentes). A 3 trouxe
/// `tipo`, `cor`, `lateral` e o `papel` de cada página (`migrar`).
pub const VERSAO_ATUAL: u32 = 3;
pub const TITULO_MAX: usize = 200;
/// Quanto um caderno excluído espera na lixeira: 30 dias.
pub const PRAZO_LIXEIRA_MS: u64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Papel {
    Pautado,
    Quadriculado,
    #[default]
    Pontilhado,
    /// Também o destino de um papel que esta versão não conhece.
    #[serde(other)]
    Liso,
}

/// Como o caderno se estende.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tipo {
    /// Páginas (`Caderno::paginas`), em branco ou de PDF.
    Folhas,
    /// Largura fixa (`LARGURA_FOLHA`, centrada em x = 0), a partir de y = 0 e sem fim para baixo.
    Rolagem,
    /// Para todos os lados. Também o destino de um tipo que esta versão não conhece: mostra tudo.
    #[default]
    #[serde(other)]
    Infinita,
}

/// Cor do papel. Página de PDF é sempre branca.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Cor {
    Branca,
    Escura,
    /// Clara ou escura conforme o tema do app.
    #[default]
    #[serde(other)]
    Tema,
}

/// De onde vem o fundo de uma página: qual PDF do caderno e qual página dele, a partir de 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fonte {
    pub arquivo: u32,
    pub pagina: u32,
}

/// Uma página, em unidades do mundo (1/96 de polegada).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Pagina {
    pub largura: f32,
    pub altura: f32,
    /// Ausente: a página de mesmo número do primeiro PDF.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fonte: Option<Fonte>,
    /// Folha sem PDF por baixo, no meio das outras.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub branca: bool,
    /// Ausente: o papel do caderno.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub papel: Option<Papel>,
}

impl Pagina {
    pub fn nova(largura: f32, altura: f32) -> Self {
        Self {
            largura,
            altura,
            fonte: None,
            branca: false,
            papel: None,
        }
    }

    pub fn em_branco(largura: f32, altura: f32) -> Self {
        Self {
            branca: true,
            ..Self::nova(largura, altura)
        }
    }
}

/// Folha A4 em 1/96 de polegada.
pub const LARGURA_FOLHA: f32 = 794.0;
pub const ALTURA_FOLHA: f32 = 1123.0;
/// Teto de folhas de um caderno: o que a interface pede é entrada, e não pode encher o disco.
pub const FOLHAS_MAX: usize = 20_000;

/// Espaço entre as páginas. O mesmo valor está em `ui/src/cadernos/paginas.ts`: a tinta importada é
/// gravada já no lugar em que a interface põe cada página.
pub const VAO_PAGINAS: f64 = 28.0;

/// Canto superior esquerdo de cada página no mundo: em coluna, centradas em x = 0.
pub fn dispor(paginas: &[Pagina]) -> Vec<(f64, f64)> {
    let mut y = 0.0;
    paginas
        .iter()
        .map(|p| {
            let canto = (-f64::from(p.largura) / 2.0, y);
            y += f64::from(p.altura) + VAO_PAGINAS;
            canto
        })
        .collect()
}

/// Canto superior esquerdo da tela no mundo e a escala.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Vista {
    pub x: f64,
    pub y: f64,
    pub escala: f64,
}

/// Identifica o arquivo de origem (PDF ou nota importada), para reabrir o mesmo caderno em vez de criar outro.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Origem {
    pub crc: u32,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Caderno {
    #[serde(default)]
    pub version: u32,
    pub id: Uuid,
    /// Vazio é "sem título": quem mostra o texto é a interface.
    pub titulo: String,
    pub criado_em: u64,
    pub alterado_em: u64,
    #[serde(default)]
    pub papel: Papel,
    #[serde(default)]
    pub tipo: Tipo,
    #[serde(default)]
    pub cor: Cor,
    /// Uma folha por vez, passando para o lado, em vez de uma embaixo da outra.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lateral: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub paginas: Vec<Pagina>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vista: Option<Vista>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origem: Option<Origem>,
}

fn raiz(store: &Store) -> PathBuf {
    store.root().join("cadernos")
}

fn lixeira(store: &Store) -> PathBuf {
    store.root().join("lixeira")
}

/// Pasta do caderno. O nome sai de um `Uuid`, então nunca escapa da raiz.
pub fn pasta(store: &Store, id: Uuid) -> PathBuf {
    raiz(store).join(id.to_string())
}

/// `arquivo`: ver `Fonte`.
pub fn caminho_pdf(store: &Store, id: Uuid, arquivo: u32) -> PathBuf {
    let nome = match arquivo {
        0 => "documento.pdf".to_string(),
        n => format!("documento-{}.pdf", u64::from(n) + 1),
    };
    pasta(store, id).join(nome)
}

pub(crate) fn limpar_titulo(titulo: &str) -> Result<String> {
    let titulo = titulo.trim();
    if titulo.chars().count() > TITULO_MAX {
        return Err(Error::Invalid(format!(
            "o título passa de {TITULO_MAX} caracteres"
        )));
    }
    Ok(titulo.to_string())
}

/// Até a versão 2 o tipo não era gravado: com páginas eram folhas (sempre de PDF, em papel branco);
/// sem elas, a tela infinita na cor do tema.
fn migrar(c: &mut Caderno) {
    if c.version < 3 && !c.paginas.is_empty() {
        c.tipo = Tipo::Folhas;
        c.cor = Cor::Branca;
    }
    c.version = VERSAO_ATUAL;
}

fn ler_json(pasta: &Path) -> Result<Caderno> {
    let path = pasta.join("caderno.json");
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(Error::NotFound("caderno".into()));
        }
        Err(e) => return Err(Error::Io { path, source: e }),
    };
    let mut c: Caderno = serde_json::from_slice(&bytes)?;
    if c.version > VERSAO_ATUAL {
        return Err(Error::Invalid(format!(
            "caderno da versão {}, mais nova que a {VERSAO_ATUAL} deste app",
            c.version
        )));
    }
    migrar(&mut c);
    // tinta e textos são gravados sem tocar no JSON: a edição mais recente é a que valer
    for nome in ["tinta", "textos"] {
        if let Some(ms) = std::fs::metadata(pasta.join(nome))
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .and_then(|d| u64::try_from(d.as_millis()).ok())
        {
            c.alterado_em = c.alterado_em.max(ms);
        }
    }
    Ok(c)
}

pub(crate) fn gravar_json(store: &Store, c: &Caderno) -> Result<()> {
    write_atomic(
        &pasta(store, c.id).join("caderno.json"),
        &serde_json::to_vec_pretty(c)?,
    )
}

pub fn ler(store: &Store, id: Uuid) -> Result<Caderno> {
    ler_json(&pasta(store, id))
}

/// Todos os cadernos, do mexido por último ao mais antigo. Pasta ilegível fica de fora e no disco.
pub fn listar(store: &Store) -> Result<Vec<Caderno>> {
    let dir = raiz(store);
    let entradas = match std::fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => {
            return Err(Error::Io {
                path: dir,
                source: e,
            });
        }
    };
    let mut todos: Vec<Caderno> = entradas
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_str()
                .is_some_and(|n| Uuid::parse_str(n).is_ok())
        })
        .filter_map(|e| ler_json(&e.path()).ok())
        .collect();
    todos.sort_by_key(|c| (std::cmp::Reverse(c.alterado_em), c.id));
    Ok(todos)
}

fn novo(titulo: &str, agora_ms: u64) -> Result<Caderno> {
    Ok(Caderno {
        version: VERSAO_ATUAL,
        id: Uuid::new_v4(),
        titulo: limpar_titulo(titulo)?,
        criado_em: agora_ms,
        alterado_em: agora_ms,
        papel: Papel::default(),
        tipo: Tipo::default(),
        cor: Cor::default(),
        lateral: false,
        paginas: Vec::new(),
        vista: None,
        origem: None,
    })
}

pub fn criar(
    store: &Store,
    titulo: &str,
    tipo: Tipo,
    papel: Papel,
    agora_ms: u64,
) -> Result<Caderno> {
    let mut c = novo(titulo, agora_ms)?;
    c.tipo = tipo;
    c.papel = papel;
    if tipo == Tipo::Folhas {
        c.cor = Cor::Branca;
        c.paginas = vec![Pagina::em_branco(LARGURA_FOLHA, ALTURA_FOLHA)];
    }
    let dir = pasta(store, c.id);
    std::fs::create_dir_all(&dir).at(&dir)?;
    gravar_json(store, &c)?;
    Ok(c)
}

/// O caderno que já veio deste mesmo arquivo, se houver. Importar nunca dá em tela infinita: a que
/// tem origem é de quando a nota perdia as folhas e a pauta, e não impede importar de novo.
pub fn achar_por_origem(store: &Store, origem: Origem) -> Result<Option<Caderno>> {
    Ok(listar(store)?
        .into_iter()
        .find(|c| c.origem == Some(origem) && c.tipo != Tipo::Infinita))
}

pub fn origem_de(arquivo: &[u8]) -> Origem {
    Origem {
        crc: crc32fast::hash(arquivo),
        bytes: arquivo.len() as u64,
    }
}

/// O que um arquivo importado traz para o caderno novo.
pub struct Conteudo<'a> {
    pub origem: Origem,
    pub tipo: Tipo,
    pub papel: Papel,
    pub cor: Cor,
    /// Só em `Tipo::Folhas`.
    pub paginas: Vec<Pagina>,
    /// Na ordem de `Fonte::arquivo`.
    pub pdfs: &'a [Vec<u8>],
    /// Lote do diário (`tinta.rs`).
    pub tinta: &'a [u8],
}

/// Cria um caderno já com conteúdo. Se algo falhar, não sobra pasta pela metade.
pub fn criar_com(store: &Store, titulo: &str, de: Conteudo, agora_ms: u64) -> Result<Caderno> {
    let mut c = novo(titulo, agora_ms)?;
    c.tipo = de.tipo;
    c.papel = de.papel;
    c.cor = de.cor;
    c.paginas = de.paginas;
    c.origem = Some(de.origem);
    let dir = pasta(store, c.id);
    std::fs::create_dir_all(&dir).at(&dir)?;
    let gravar = || {
        for (i, pdf) in (0u32..).zip(de.pdfs) {
            write_atomic(&caminho_pdf(store, c.id, i), pdf)?;
        }
        tinta::acrescentar(&dir.join("tinta"), de.tinta)?;
        // o JSON por último: sem ele a pasta não conta como caderno
        gravar_json(store, &c)
    };
    if let Err(e) = gravar() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(c)
}

/// Cria um caderno sobre um PDF já lido e medido.
pub fn criar_com_pdf(
    store: &Store,
    titulo: &str,
    pdf: Vec<u8>,
    paginas: Vec<Pagina>,
    agora_ms: u64,
) -> Result<Caderno> {
    if paginas.is_empty() {
        return Err(Error::Invalid("PDF sem páginas".into()));
    }
    let conteudo = Conteudo {
        origem: origem_de(&pdf),
        tipo: Tipo::Folhas,
        papel: Papel::Liso,
        cor: Cor::Branca,
        paginas,
        pdfs: &[pdf],
        tinta: &[],
    };
    criar_com(store, titulo, conteudo, agora_ms)
}

pub fn renomear(store: &Store, id: Uuid, titulo: &str, agora_ms: u64) -> Result<Caderno> {
    let mut c = ler(store, id)?;
    c.titulo = limpar_titulo(titulo)?;
    c.alterado_em = agora_ms;
    gravar_json(store, &c)?;
    Ok(c)
}

pub fn definir_papel(store: &Store, id: Uuid, papel: Papel, agora_ms: u64) -> Result<()> {
    let mut c = ler(store, id)?;
    c.papel = papel;
    // a escolha vale para o caderno todo, inclusive as folhas que vieram com papel próprio
    for p in &mut c.paginas {
        p.papel = None;
    }
    c.alterado_em = agora_ms;
    gravar_json(store, &c)
}

pub fn definir_cor(store: &Store, id: Uuid, cor: Cor, agora_ms: u64) -> Result<()> {
    let mut c = ler(store, id)?;
    c.cor = cor;
    c.alterado_em = agora_ms;
    gravar_json(store, &c)
}

/// Como a `vista`, é só o jeito de olhar: `alterado_em` não muda.
pub fn definir_lateral(store: &Store, id: Uuid, lateral: bool) -> Result<()> {
    let mut c = ler(store, id)?;
    c.lateral = lateral;
    gravar_json(store, &c)
}

/// Troca a lista de folhas: as que nascem, as vazias que somem e a que a pessoa excluiu. Quem chama
/// já gravou a tinta no lugar novo. Folha em branco não é edição; mexer nas de PDF é, e muda a data.
pub fn definir_folhas(
    store: &Store,
    id: Uuid,
    paginas: Vec<Pagina>,
    agora_ms: u64,
) -> Result<Caderno> {
    let mut c = ler(store, id)?;
    if c.tipo != Tipo::Folhas || c.paginas.is_empty() {
        return Err(Error::Invalid("o caderno não tem folhas".into()));
    }
    if !(1..=FOLHAS_MAX).contains(&paginas.len()) {
        return Err(Error::Invalid("número de folhas fora do limite".into()));
    }
    let medida = |v: f32| v.is_finite() && v > 0.0;
    if !paginas
        .iter()
        .all(|p| medida(p.largura) && medida(p.altura))
    {
        return Err(Error::Invalid("tamanho de folha inválido".into()));
    }
    let arquivos: BTreeSet<u32> = paginas
        .iter()
        .filter(|p| !p.branca)
        .map(|p| p.fonte.map_or(0, |f| f.arquivo))
        .collect();
    if !arquivos.iter().all(|a| caminho_pdf(store, id, *a).exists()) {
        return Err(Error::Invalid("folha de um PDF que não existe".into()));
    }
    let de_pdf = |l: &[Pagina]| l.iter().filter(|p| !p.branca).count();
    if de_pdf(&c.paginas) != de_pdf(&paginas) {
        c.alterado_em = agora_ms;
    }
    c.paginas = paginas;
    gravar_json(store, &c)?;
    Ok(c)
}

/// Guarda onde a pessoa estava olhando. Olhar não é editar: `alterado_em` não muda.
pub fn definir_vista(store: &Store, id: Uuid, vista: Vista) -> Result<()> {
    if ![vista.x, vista.y, vista.escala]
        .iter()
        .all(|v| v.is_finite())
        || vista.escala <= 0.0
    {
        return Err(Error::Invalid("vista inválida".into()));
    }
    let mut c = ler(store, id)?;
    c.vista = Some(vista);
    gravar_json(store, &c)
}

pub fn ler_tinta(store: &Store, id: Uuid) -> Result<Vec<u8>> {
    tinta::ler(&pasta(store, id).join("tinta"))
}

pub fn acrescentar_tinta(store: &Store, id: Uuid, lote: &[u8]) -> Result<()> {
    let dir = pasta(store, id);
    if !dir.join("caderno.json").exists() {
        return Err(Error::NotFound("caderno".into()));
    }
    tinta::acrescentar(&dir.join("tinta"), lote)
}

/// A miniatura, ou vazio se ainda não há.
pub fn ler_miniatura(store: &Store, id: Uuid) -> Result<Vec<u8>> {
    let path = pasta(store, id).join("miniatura");
    match std::fs::read(&path) {
        Ok(b) => Ok(b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(Error::Io { path, source: e }),
    }
}

pub fn gravar_miniatura(store: &Store, id: Uuid, imagem: &[u8]) -> Result<()> {
    ler(store, id)?;
    write_atomic(&pasta(store, id).join("miniatura"), imagem)
}

/// Move o caderno para a lixeira.
pub fn excluir(store: &Store, id: Uuid, agora_ms: u64) -> Result<()> {
    let de = pasta(store, id);
    if !de.exists() {
        return Err(Error::NotFound("caderno".into()));
    }
    let lix = lixeira(store);
    std::fs::create_dir_all(&lix).at(&lix)?;
    std::fs::rename(&de, lix.join(format!("{agora_ms}-{id}"))).at(&de)
}

/// `(instante, id)` do nome de uma pasta da lixeira.
fn nome_na_lixeira(nome: &str) -> Option<(u64, Uuid)> {
    let (ms, id) = nome.split_once('-')?;
    Some((ms.parse().ok()?, Uuid::parse_str(id).ok()?))
}

pub(crate) fn na_lixeira(store: &Store) -> Vec<(u64, Uuid, PathBuf)> {
    std::fs::read_dir(lixeira(store))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let (ms, id) = nome_na_lixeira(e.file_name().to_str()?)?;
            Some((ms, id, e.path()))
        })
        .collect()
}

/// Desfaz `excluir` (a exclusão mais recente desta id).
pub fn restaurar(store: &Store, id: Uuid) -> Result<Caderno> {
    let (_, _, de) = na_lixeira(store)
        .into_iter()
        .filter(|(_, i, _)| *i == id)
        .max_by_key(|(ms, ..)| *ms)
        .ok_or_else(|| Error::NotFound("caderno".into()))?;
    std::fs::rename(&de, pasta(store, id)).at(&de)?;
    ler(store, id)
}

/// Apaga de vez o que está na lixeira há mais de `PRAZO_LIXEIRA_MS`. Só mexe em pastas com o nome
/// que `excluir` dá.
pub fn esvaziar_lixeira(store: &Store, agora_ms: u64) {
    for (ms, _, path) in na_lixeira(store) {
        if agora_ms.saturating_sub(ms) > PRAZO_LIXEIRA_MS {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        (d, s)
    }

    fn criar_infinita(s: &Store, titulo: &str, agora: u64) -> Result<Caderno> {
        criar(s, titulo, Tipo::Infinita, Papel::Pontilhado, agora)
    }

    #[test]
    fn cria_lista_e_renomeia() {
        let (_d, s) = store();
        assert!(listar(&s).unwrap().is_empty());
        let a = criar_infinita(&s, " Aula ", 10).unwrap();
        let b = criar_infinita(&s, "", 20).unwrap();
        assert_eq!(a.titulo, "Aula");
        let ids = |s: &Store| listar(s).unwrap().iter().map(|c| c.id).collect::<Vec<_>>();
        assert_eq!(ids(&s), [b.id, a.id]);
        renomear(&s, a.id, "Física", 30).unwrap();
        assert_eq!(ids(&s), [a.id, b.id]);
        assert!(renomear(&s, a.id, &"x".repeat(TITULO_MAX + 1), 40).is_err());
        assert!(matches!(
            renomear(&s, Uuid::new_v4(), "x", 1),
            Err(Error::NotFound(_))
        ));
    }

    #[test]
    fn olhar_nao_muda_a_data_e_vista_invalida_e_recusada() {
        let (_d, s) = store();
        let c = criar_infinita(&s, "a", 10).unwrap();
        let v = Vista {
            x: 1.5,
            y: -2.0,
            escala: 2.0,
        };
        definir_vista(&s, c.id, v).unwrap();
        let lido = ler(&s, c.id).unwrap();
        assert_eq!((lido.vista, lido.alterado_em), (Some(v), 10));
        assert!(
            definir_vista(
                &s,
                c.id,
                Vista {
                    x: f64::NAN,
                    y: 0.0,
                    escala: 1.0
                }
            )
            .is_err()
        );
    }

    #[test]
    fn pdf_e_copiado_e_reconhecido_de_novo() {
        let (_d, s) = store();
        let pag = vec![Pagina::nova(800.0, 1000.0)];
        let c = criar_com_pdf(&s, "Artigo", b"%PDF-x".to_vec(), pag, 5).unwrap();
        assert_eq!(std::fs::read(caminho_pdf(&s, c.id, 0)).unwrap(), b"%PDF-x");
        let achado = achar_por_origem(&s, origem_de(b"%PDF-x")).unwrap();
        assert_eq!(achado.map(|a| a.id), Some(c.id));
        assert!(
            achar_por_origem(&s, origem_de(b"%PDF-y"))
                .unwrap()
                .is_none()
        );
        assert!(criar_com_pdf(&s, "", vec![], vec![], 5).is_err());
    }

    #[test]
    fn caderno_da_versao_1_abre_igual() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        std::fs::create_dir_all(pasta(&s, id)).unwrap();
        let json = format!(
            r#"{{"version":1,"id":"{id}","titulo":"Artigo","criadoEm":5,"alteradoEm":6,
            "papel":"liso","paginas":[{{"largura":800.0,"altura":1000.0}}]}}"#
        );
        std::fs::write(pasta(&s, id).join("caderno.json"), json).unwrap();
        let c = ler(&s, id).unwrap();
        assert_eq!(c.paginas, [Pagina::nova(800.0, 1000.0)]);
        assert_eq!((c.tipo, c.cor), (Tipo::Folhas, Cor::Branca));
        // o que não se usa não vai para o arquivo
        let v = serde_json::to_string(&c.paginas).unwrap();
        assert_eq!(v, r#"[{"largura":800.0,"altura":1000.0}]"#);
    }

    #[test]
    fn caderno_da_versao_2_ganha_o_tipo_uma_vez_so() {
        let (_d, s) = store();
        let grava = |paginas: &str| {
            let id = Uuid::new_v4();
            std::fs::create_dir_all(pasta(&s, id)).unwrap();
            let json = format!(
                r#"{{"version":2,"id":"{id}","titulo":"","criadoEm":5,"alteradoEm":6,
                "papel":"pautado"{paginas}}}"#
            );
            std::fs::write(pasta(&s, id).join("caderno.json"), json).unwrap();
            id
        };
        let infinita = ler(&s, grava("")).unwrap();
        assert_eq!(
            (infinita.tipo, infinita.cor, infinita.papel),
            (Tipo::Infinita, Cor::Tema, Papel::Pautado)
        );
        let id = grava(r#","paginas":[{"largura":800.0,"altura":1000.0,"branca":true}]"#);
        assert_eq!(ler(&s, id).unwrap().cor, Cor::Branca);
        // depois de gravado na versão nova, a escolha da pessoa não é desfeita ao reler
        definir_cor(&s, id, Cor::Escura, 9).unwrap();
        let c = ler(&s, id).unwrap();
        assert_eq!((c.version, c.cor), (VERSAO_ATUAL, Cor::Escura));
    }

    #[test]
    fn tipo_e_cor_desconhecidos_mostram_tudo() {
        let de = |s| serde_json::from_str::<Tipo>(s).unwrap();
        assert_eq!(de("\"espiral\""), Tipo::Infinita);
        assert_eq!(de("\"rolagem\""), Tipo::Rolagem);
        assert_eq!(serde_json::from_str::<Cor>("\"anil\"").unwrap(), Cor::Tema);
        assert_eq!(serde_json::to_string(&Tipo::Folhas).unwrap(), "\"folhas\"");
        assert_eq!(serde_json::to_string(&Cor::Branca).unwrap(), "\"branca\"");
    }

    #[test]
    fn a_lista_de_folhas_e_trocada_inteira() {
        let (_d, s) = store();
        let c = criar(&s, "", Tipo::Folhas, Papel::Pautado, 5).unwrap();
        let folha = Pagina::em_branco(794.0, 1123.0);
        assert_eq!(c.paginas, [folha]);
        let c = definir_folhas(&s, c.id, vec![folha; 3], 9).unwrap();
        assert_eq!((c.paginas.len(), c.alterado_em), (3, 5));
        for ruim in [
            vec![],
            vec![folha; FOLHAS_MAX + 1],
            vec![Pagina::em_branco(0.0, 10.0)],
            vec![Pagina::em_branco(10.0, f32::NAN)],
            vec![Pagina::nova(10.0, 10.0)], // não há PDF
        ] {
            assert!(definir_folhas(&s, c.id, ruim, 9).is_err());
        }
        assert_eq!(ler(&s, c.id).unwrap().paginas.len(), 3);

        let c = criar(&s, "", Tipo::Rolagem, Papel::Liso, 5).unwrap();
        assert!(definir_folhas(&s, c.id, vec![folha], 9).is_err());
    }

    #[test]
    fn excluir_pagina_de_pdf_guarda_de_qual_pagina_vem_cada_folha() {
        let (_d, s) = store();
        let pdf = vec![Pagina::nova(800.0, 1000.0), Pagina::nova(600.0, 500.0)];
        let c = criar_com_pdf(&s, "", b"%PDF".to_vec(), pdf, 5).unwrap();
        let fonte = |arquivo| Some(Fonte { arquivo, pagina: 1 });
        let resta = Pagina {
            fonte: fonte(0),
            ..c.paginas[1]
        };
        let agora = c.alterado_em + 1_000_000_000_000;
        definir_folhas(&s, c.id, vec![resta], agora).unwrap();
        let c = ler(&s, c.id).unwrap();
        assert_eq!((c.paginas[0], c.alterado_em), (resta, agora));
        let outro = Pagina {
            fonte: fonte(7),
            ..resta
        };
        assert!(definir_folhas(&s, c.id, vec![outro], agora).is_err());
    }

    #[test]
    fn mudar_o_papel_vale_para_todas_as_folhas() {
        let (_d, s) = store();
        let c = criar(&s, "", Tipo::Folhas, Papel::Liso, 5).unwrap();
        let mut com = c.clone();
        com.paginas[0].papel = Some(Papel::Pautado);
        gravar_json(&s, &com).unwrap();
        assert_eq!(
            ler(&s, c.id).unwrap().paginas[0].papel,
            Some(Papel::Pautado)
        );
        definir_papel(&s, c.id, Papel::Quadriculado, 9).unwrap();
        let c = ler(&s, c.id).unwrap();
        assert_eq!((c.papel, c.paginas[0].papel), (Papel::Quadriculado, None));
    }

    #[test]
    fn dispor_e_o_mesmo_da_interface() {
        // os mesmos números estão em ui/src/cadernos/motor.test.ts
        let p = [Pagina::nova(800.0, 1000.0), Pagina::nova(600.0, 400.0)];
        assert_eq!(dispor(&p), [(-400.0, 0.0), (-300.0, 1028.0)]);
    }

    #[test]
    fn lixeira_restaura_e_so_apaga_o_vencido() {
        let (d, s) = store();
        let a = criar_infinita(&s, "a", 1).unwrap();
        let b = criar_infinita(&s, "b", 1).unwrap();
        excluir(&s, a.id, 100).unwrap();
        assert_eq!(listar(&s).unwrap().len(), 1);
        assert_eq!(restaurar(&s, a.id).unwrap().titulo, "a");
        excluir(&s, a.id, 100).unwrap();
        excluir(&s, b.id, 200).unwrap();
        std::fs::create_dir_all(d.path().join("lixeira/outra-coisa")).unwrap();
        esvaziar_lixeira(&s, 150 + PRAZO_LIXEIRA_MS);
        assert!(restaurar(&s, a.id).is_err());
        assert!(restaurar(&s, b.id).is_ok());
        assert!(d.path().join("lixeira/outra-coisa").exists());
    }

    #[test]
    fn json_ilegivel_ou_do_futuro_nao_derruba_a_lista() {
        let (_d, s) = store();
        let a = criar_infinita(&s, "a", 1).unwrap();
        let b = criar_infinita(&s, "b", 1).unwrap();
        criar_infinita(&s, "c", 1).unwrap();
        std::fs::write(pasta(&s, a.id).join("caderno.json"), "{").unwrap();
        let futuro = Caderno {
            version: VERSAO_ATUAL + 1,
            ..b
        };
        gravar_json(&s, &futuro).unwrap();
        assert_eq!(listar(&s).unwrap().len(), 1);
        assert!(pasta(&s, a.id).exists());
    }

    #[test]
    fn papel_desconhecido_vira_liso() {
        assert_eq!(
            serde_json::from_str::<Papel>("\"hexagonal\"").unwrap(),
            Papel::Liso
        );
        assert_eq!(serde_json::to_string(&Papel::Liso).unwrap(), "\"liso\"");
    }

    #[test]
    fn tinta_de_caderno_que_nao_existe_e_recusada() {
        let (_d, s) = store();
        assert!(acrescentar_tinta(&s, Uuid::new_v4(), &[2, 0, 0, 0, 0]).is_err());
    }
}
