//! O texto da escrita à mão: como a tinta é dividida para o reconhecedor, onde o resultado fica e a
//! pesquisa nele. Quem reconhece é o sistema (`crates/app/src/escrita.rs`).
//!
//! O arquivo `escrita` de um caderno é derivado da tinta: apagado ou ilegível, é refeito. A tinta é
//! lida em blocos (`dividir`), e cada um guarda a marca dos traços que tinha: numa edição, só o
//! bloco mexido volta ao reconhecedor.

use crate::atomic::write_atomic;
use crate::cadernos::{self, Caderno};
use crate::error::{Error, Result};
use crate::store::Store;
use crate::textos::{self, Texto};
use crate::tinta;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use uuid::Uuid;

/// Some 1 quando o que se guarda ou o jeito de dividir mudar: os arquivos antigos são refeitos.
const VERSAO: u32 = 1;
/// Altura de tinta que um bloco cobre, em unidades do mundo: umas dez linhas.
const BLOCO: f64 = 400.0;
/// Acima disto o bloco também é dividido na horizontal, onde houver espaço livre.
const TRACOS_MAX: usize = 600;
const COLUNA: f64 = 800.0;
const VAO_COLUNA: f64 = 40.0;
/// A posição do marca-texto em `CANETAS` (ui/src/cadernos/traco.ts): ele não é escrita.
const MARCA_TEXTO: u8 = 3;
/// Tamanho de um traço comum de letra, em unidades do mundo.
const LETRA: f64 = 30.0;
/// Outras leituras guardadas por palavra.
pub const OUTRAS_MAX: usize = 5;
/// Lugares devolvidos por caderno.
const LUGARES_MAX: usize = 500;

/// x0, y0, x1, y1 no mundo.
pub type Caixa = [f64; 4];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Palavra {
    pub texto: String,
    /// O que mais ela poderia ser, da leitura mais provável à menos.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outras: Vec<String>,
    pub caixa: Caixa,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Linha {
    pub texto: String,
    pub palavras: Vec<Palavra>,
}

impl Linha {
    fn caixa(&self) -> Option<Caixa> {
        self.palavras.iter().map(|p| p.caixa).reduce(unir)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Lido {
    pub marca: String,
    pub linhas: Vec<Linha>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Escrita {
    version: u32,
    /// A tinta de que saiu (`marca_da_tinta`).
    tinta: String,
    pub blocos: Vec<Lido>,
}

/// Um traço como o reconhecedor o quer: só o caminho da ponta.
#[derive(Debug, Clone, PartialEq)]
pub struct Caminho {
    pub id: u32,
    pub pontos: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Bloco {
    pub marca: String,
    /// Na ordem em que foram escritos: o reconhecedor depende dela.
    pub tracos: Vec<Caminho>,
}

fn unir(a: Caixa, b: Caixa) -> Caixa {
    [
        a[0].min(b[0]),
        a[1].min(b[1]),
        a[2].max(b[2]),
        a[3].max(b[3]),
    ]
}

fn caixa_de(c: &Caminho) -> Caixa {
    c.pontos
        .iter()
        .map(|p| [p[0], p[1], p[0], p[1]])
        .reduce(unir)
        .unwrap_or_default()
}

/// Os caminhos dos traços de escrita. `bytes`: o que `cadernos::ler_tinta` devolve.
pub fn caminhos(bytes: &[u8]) -> Result<Vec<Caminho>> {
    let f32_em = |b: &[u8]| f64::from(f32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let f64_em = |b: &[u8]| f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
    Ok(tinta::dividir_tracos(bytes)?
        .into_iter()
        .filter(|(_, t)| t[4] != MARCA_TEXTO)
        .map(|(id, t)| {
            let (x, y) = (f64_em(&t[16..24]), f64_em(&t[24..32]));
            let pontos = t[tinta::TRACO_CABECALHO..]
                .as_chunks::<{ tinta::PONTO }>()
                .0
                .iter()
                .map(|p| [x + f32_em(&p[0..4]), y + f32_em(&p[4..8])])
                .collect();
            Caminho { id, pontos }
        })
        .collect())
}

/// Junta o que se cruza num eixo (`k`: 0 para x, 1 para y) e separa os grupos pela casa da grade em
/// que começam. A grade é fixa no mundo: escrever num lugar não muda a divisão nos outros.
fn cortar(
    mut v: Vec<(Caixa, Caminho)>,
    k: usize,
    vao: f64,
    casa: f64,
) -> Vec<Vec<(Caixa, Caminho)>> {
    v.sort_by(|a, b| a.0[k].total_cmp(&b.0[k]));
    let mut casas: BTreeMap<i64, Vec<(Caixa, Caminho)>> = BTreeMap::new();
    let (mut fim, mut atual) = (f64::NEG_INFINITY, 0);
    for (c, t) in v {
        if c[k] > fim + vao {
            atual = (c[k] / casa).floor() as i64;
        }
        fim = fim.max(c[k + 2]);
        casas.entry(atual).or_default().push((c, t));
    }
    casas.into_values().collect()
}

/// Divide a escrita em blocos sem partir uma linha.
pub fn dividir(caminhos: Vec<Caminho>) -> Vec<Bloco> {
    let v = caminhos
        .into_iter()
        .filter(|c| c.pontos.iter().flatten().all(|n| n.is_finite()))
        .map(|c| (caixa_de(&c), c))
        .collect();
    cortar(v, 1, 1.0, BLOCO)
        .into_iter()
        .flat_map(|b| {
            if b.len() > TRACOS_MAX {
                cortar(b, 0, VAO_COLUNA, COLUNA)
            } else {
                vec![b]
            }
        })
        .map(|b| {
            let mut tracos: Vec<_> = b.into_iter().map(|(_, t)| t).collect();
            tracos.sort_by_key(|t| t.id);
            Bloco {
                marca: marca_de(&tracos),
                tracos,
            }
        })
        .collect()
}

/// Por quanto multiplicar os pontos antes de entregá-los ao reconhecedor. Ele espera letra de tamanho
/// comum, e quem escreve na tela infinita com muito zoom faz letras minúsculas ou enormes no mundo.
/// A folga dos dois lados é a que ele aguenta sem piorar.
pub fn escala_de_leitura(tracos: &[Caminho]) -> f64 {
    let mut lados: Vec<f64> = tracos
        .iter()
        .map(|t| {
            let c = caixa_de(t);
            (c[2] - c[0]).max(c[3] - c[1])
        })
        .collect();
    lados.sort_by(f64::total_cmp);
    let tipico = lados.get(lados.len() * 3 / 4).copied().unwrap_or_default();
    if tipico <= 0.0 || (LETRA * 0.4..=LETRA * 3.0).contains(&tipico) {
        1.0
    } else {
        LETRA / tipico
    }
}

fn marca_de(tracos: &[Caminho]) -> String {
    let mut h = crc32fast::Hasher::new();
    let mut n = 0;
    for t in tracos {
        n += t.pontos.len();
        h.update(&(t.pontos.len() as u64).to_le_bytes());
        for v in t.pontos.iter().flatten() {
            h.update(&v.to_le_bytes());
        }
    }
    format!("{:08x}-{}-{n}", h.finalize(), tracos.len())
}

// ---- em disco ----

fn arquivo(store: &Store, id: Uuid) -> PathBuf {
    cadernos::pasta(store, id).join("escrita")
}

/// Muda quando a tinta muda. `None`: não há tinta.
pub fn marca_da_tinta(store: &Store, id: Uuid) -> Option<String> {
    let m = std::fs::metadata(cadernos::pasta(store, id).join("tinta")).ok()?;
    let quando = m.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    (m.len() > tinta::MAGICO.len() as u64).then(|| format!("{}-{}", m.len(), quando.as_nanos()))
}

/// O que já foi lido, ou `None` se não há ou não serve mais.
pub fn ler(store: &Store, id: Uuid) -> Option<Escrita> {
    let bytes = std::fs::read(arquivo(store, id)).ok()?;
    serde_json::from_slice::<Escrita>(&bytes)
        .ok()
        .filter(|e| e.version == VERSAO)
}

pub fn gravar(store: &Store, id: Uuid, tinta: String, blocos: Vec<Lido>) -> Result<()> {
    // o caderno pode ter ido para a lixeira enquanto era lido: não recria a pasta
    if !cadernos::pasta(store, id).join("caderno.json").exists() {
        return Err(Error::NotFound("caderno".into()));
    }
    let e = Escrita {
        version: VERSAO,
        tinta,
        blocos,
    };
    write_atomic(&arquivo(store, id), &serde_json::to_vec(&e)?)
}

/// Os cadernos cuja escrita ainda não foi lida, ou mudou depois, do mexido por último ao mais antigo.
pub fn atrasados(store: &Store) -> Result<Vec<Uuid>> {
    Ok(cadernos::listar(store)?
        .into_iter()
        .filter(|c| {
            marca_da_tinta(store, c.id)
                .is_some_and(|m| ler(store, c.id).is_none_or(|e| e.tinta != m))
        })
        .map(|c| c.id)
        .collect())
}

// ---- texto ----

/// Na ordem de leitura: de cima para baixo, e da esquerda para a direita no que está lado a lado.
/// Cada item é o que divide a mesma altura.
fn em_fileiras(linhas: &[Linha]) -> Vec<Vec<&Linha>> {
    let mut v: Vec<(Caixa, &Linha)> = linhas
        .iter()
        .filter_map(|l| Some((l.caixa()?, l)))
        .collect();
    let meio = |c: &Caixa| f64::midpoint(c[1], c[3]);
    v.sort_by(|a, b| meio(&a.0).total_cmp(&meio(&b.0)));
    let mut fileiras: Vec<(Caixa, Vec<(Caixa, &Linha)>)> = Vec::new();
    for (c, l) in v {
        match fileiras.last_mut() {
            Some((f, itens))
                if meio(&c) < f[3]
                    && meio(f) > c[1]
                    && itens.iter().all(|(o, _)| c[0] >= o[2] || c[2] <= o[0]) =>
            {
                itens.push((c, l));
            }
            _ => fileiras.push((c, vec![(c, l)])),
        }
    }
    fileiras
        .into_iter()
        .map(|(_, mut itens)| {
            itens.sort_by(|a, b| a.0[0].total_cmp(&b.0[0]));
            itens.into_iter().map(|(_, l)| l).collect()
        })
        .collect()
}

/// O texto de uma seleção, uma linha escrita por linha.
pub fn texto_de(linhas: &[Linha]) -> String {
    em_fileiras(linhas)
        .iter()
        .map(|f| {
            let partes: Vec<_> = f.iter().map(|l| l.texto.trim()).collect();
            partes.join(" ")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ---- pesquisa ----

fn sem_acento(c: char) -> char {
    match c {
        'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' => 'a',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' => 'i',
        'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
        'ú' | 'ù' | 'û' | 'ü' => 'u',
        'ç' => 'c',
        'ñ' => 'n',
        _ => c,
    }
}

/// Minúsculas, sem acento nem pontuação.
fn simples(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .map(sem_acento)
        .filter(|c| c.is_alphanumeric() || matches!(c, '%' | '$'))
        .collect()
}

/// Quantas trocas, letras a mais ou a menos separam as duas, se não passarem de `max`.
fn perto(a: &[char], b: &[char], max: usize) -> bool {
    if a.len().abs_diff(b.len()) > max {
        return false;
    }
    let mut linha: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diagonal = linha[0];
        linha[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let custo = diagonal + usize::from(x != y);
            diagonal = linha[j + 1];
            linha[j + 1] = custo.min(diagonal + 1).min(linha[j] + 1);
        }
        if linha.iter().all(|v| *v > max) {
            return false;
        }
    }
    linha[b.len()] <= max
}

struct Termo {
    texto: String,
    letras: Vec<char>,
    /// Um algarismo trocado é outro número: só vale a leitura principal, sem aproximação.
    numero: bool,
}

impl Termo {
    /// Quanto a palavra se parece com o termo: 0 é certeza. `formas`: a leitura e as outras.
    fn nota(&self, formas: &[String]) -> Option<u8> {
        let contem = |f: &String| match self.letras.len() {
            1 => *f == self.texto,
            2 => f.starts_with(&self.texto),
            _ => f.contains(&self.texto),
        };
        let (principal, outras) = formas.split_first()?;
        if contem(principal) {
            return Some(0);
        }
        if self.numero {
            return None;
        }
        if self.letras.len() > 2 && outras.iter().any(contem) {
            return Some(1);
        }
        let folga = match self.letras.len() {
            0..5 => return None,
            5..8 => 1,
            _ => 2,
        };
        let parecida = |f: &String| {
            let f: Vec<char> = f.chars().collect();
            // o começo da palavra também vale: a pessoa pode não ter acabado de digitar
            perto(&self.letras, &f, folga)
                || f.len() > self.letras.len()
                    && perto(&self.letras, &f[..self.letras.len()], folga)
        };
        formas.iter().any(parecida).then_some(2)
    }
}

fn termos(consulta: &str) -> Vec<Termo> {
    consulta
        .split_whitespace()
        .map(simples)
        .filter(|s| !s.is_empty())
        .map(|texto| Termo {
            letras: texto.chars().collect(),
            numero: texto.chars().any(char::is_numeric),
            texto,
        })
        .collect()
}

/// Um trecho escrito que casou com a pesquisa.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lugar {
    /// A linha inteira, como foi lida.
    pub linha: String,
    pub caixa: Caixa,
    /// Casou por semelhança: pode ser outra palavra.
    pub parecido: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Achado {
    pub caderno: Caderno,
    pub no_titulo: bool,
    /// Na ordem de leitura.
    pub lugares: Vec<Lugar>,
}

struct Pronta {
    linha: String,
    palavras: Vec<(Vec<String>, Caixa)>,
}

/// O texto digitado, como se tivesse sido lido. Onde a linha quebra na tela só a interface sabe: a
/// caixa de cada palavra é a do texto todo.
fn digitado(t: &Texto) -> impl Iterator<Item = Linha> {
    let caixa = [t.x, t.y, t.x + t.largura, t.y + t.altura];
    t.texto.lines().map(move |l| Linha {
        texto: l.trim().into(),
        palavras: l
            .split_whitespace()
            .map(|p| Palavra {
                texto: p.into(),
                outras: Vec::new(),
                caixa,
            })
            .collect(),
    })
}

fn preparar(e: Option<Escrita>, textos: &[Texto]) -> Vec<Pronta> {
    let linhas: Vec<Linha> = e
        .into_iter()
        .flat_map(|e| e.blocos)
        .flat_map(|b| b.linhas)
        .chain(textos.iter().flat_map(digitado))
        .collect();
    em_fileiras(&linhas)
        .into_iter()
        .flatten()
        .map(|l| Pronta {
            linha: l.texto.clone(),
            palavras: l
                .palavras
                .iter()
                .map(|p| {
                    let mut formas = vec![simples(&p.texto)];
                    for o in &p.outras {
                        let s = simples(o);
                        if !formas.contains(&s) {
                            formas.push(s);
                        }
                    }
                    (formas, p.caixa)
                })
                .collect(),
        })
        .collect()
}

fn na_linha(l: &Pronta, termos: &[Termo]) -> Vec<Lugar> {
    let mut v: Vec<Lugar> = l
        .palavras
        .windows(termos.len())
        .filter_map(|j| {
            let mut pior = 0;
            for ((formas, _), t) in j.iter().zip(termos) {
                pior = pior.max(t.nota(formas)?);
            }
            Some(Lugar {
                linha: l.linha.clone(),
                caixa: j.iter().map(|(_, c)| *c).reduce(unir)?,
                parecido: pior > 1,
            })
        })
        .collect();
    // o termo repetido numa linha digitada cai sempre na mesma caixa
    v.dedup_by(|a, b| a.caixa == b.caixa);
    v
}

/// Muda quando o arquivo muda. Vazia: não há arquivo.
fn marca_do_arquivo(path: &Path) -> String {
    let quando = |m: &std::fs::Metadata| m.modified().ok()?.duration_since(UNIX_EPOCH).ok();
    std::fs::metadata(path)
        .ok()
        .and_then(|m| Some(format!("{}-{}", m.len(), quando(&m)?.as_nanos())))
        .unwrap_or_default()
}

/// A escrita e o texto digitado dos cadernos na memória, pronta para pesquisar. Relê do disco só o que mudou.
#[derive(Default)]
pub struct Indice {
    prontas: HashMap<Uuid, (String, Arc<Vec<Pronta>>)>,
}

impl Indice {
    fn de(&mut self, store: &Store, id: Uuid) -> Option<Arc<Vec<Pronta>>> {
        let marca = [arquivo(store, id), textos::arquivo(store, id)]
            .map(|p| marca_do_arquivo(&p))
            .join("+");
        if let Some((_, p)) = self.prontas.get(&id).filter(|(q, _)| *q == marca) {
            return Some(p.clone());
        }
        let digitados = textos::ler(store, id).unwrap_or_default();
        let p = Arc::new(preparar(ler(store, id), &digitados));
        self.prontas.insert(id, (marca, p.clone()));
        Some(p)
    }

    /// Os cadernos com a consulta no título ou na escrita. Certezas primeiro; depois, os mexidos por
    /// último. `so`: procura num caderno só.
    pub fn procurar(
        &mut self,
        store: &Store,
        consulta: &str,
        so: Option<Uuid>,
    ) -> Result<Vec<Achado>> {
        let termos = termos(consulta);
        if termos.is_empty() {
            return Ok(Vec::new());
        }
        let todos = match so {
            Some(id) => vec![cadernos::ler(store, id)?],
            None => {
                let t = cadernos::listar(store)?;
                self.prontas.retain(|id, _| t.iter().any(|c| c.id == *id));
                t
            }
        };
        let mut out = Vec::new();
        for c in todos {
            let titulo: Vec<_> = c.titulo.split_whitespace().map(simples).collect();
            let no_titulo = titulo
                .windows(termos.len())
                .any(|j| j.iter().zip(&termos).all(|(p, t)| p.contains(&t.texto)));
            let lugares: Vec<Lugar> = self
                .de(store, c.id)
                .iter()
                .flat_map(|p| p.iter())
                .flat_map(|l| na_linha(l, &termos))
                .take(LUGARES_MAX)
                .collect();
            if no_titulo || !lugares.is_empty() {
                out.push(Achado {
                    caderno: c,
                    no_titulo,
                    lugares,
                });
            }
        }
        // a ordenação é estável: entre iguais fica a ordem de `listar`
        out.sort_by_key(|a| !a.no_titulo && a.lugares.iter().all(|l| l.parecido));
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cadernos::{Papel, Tipo};

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        (d, s)
    }

    fn risco(id: u32, x: f64, y: f64) -> Caminho {
        Caminho {
            id,
            pontos: vec![[x, y], [x + 10.0, y + 20.0]],
        }
    }

    fn palavra(texto: &str, outras: &[&str], x: f64, y: f64) -> Palavra {
        Palavra {
            texto: texto.into(),
            outras: outras.iter().map(|s| (*s).to_string()).collect(),
            caixa: [x, y, x + 50.0, y + 20.0],
        }
    }

    /// Palavras separadas por espaço, cada uma com 60 de largura.
    fn linha(texto: &str, x: f64, y: f64) -> Linha {
        let p = texto.split(' ').zip(0u8..);
        Linha {
            texto: texto.into(),
            palavras: p
                .map(|(t, i)| palavra(t, &[], x + 60.0 * f64::from(i), y))
                .collect(),
        }
    }

    fn caderno(s: &Store, titulo: &str, linhas: Vec<Linha>) -> Uuid {
        let c = cadernos::criar(s, titulo, Tipo::Folhas, Papel::Liso, 5).unwrap();
        let lido = Lido {
            marca: "m".into(),
            linhas,
        };
        gravar(s, c.id, "t".into(), vec![lido]).unwrap();
        c.id
    }

    fn achar(s: &Store, consulta: &str) -> Vec<(String, bool)> {
        Indice::default()
            .procurar(s, consulta, None)
            .unwrap()
            .into_iter()
            .flat_map(|a| a.lugares)
            .map(|l| (l.linha, l.parecido))
            .collect()
    }

    fn lote(tracos: &[(u32, u8, (f64, f64))]) -> Vec<u8> {
        let (mut t, mut l) = (Vec::new(), Vec::new());
        for (id, caneta, origem) in tracos {
            let p = [[0.0, 0.0, 1.0, 1.0, 0.0], [10.0, 20.0, 1.0, 1.0, 8.0]];
            tinta::codificar_traco(&mut t, *id, *caneta, 0, 2.0, *origem, &p);
        }
        tinta::lote_gravar(&mut l, &t).unwrap();
        l
    }

    #[test]
    fn da_tinta_saem_os_caminhos_sem_o_marca_texto() {
        let (_d, s) = store();
        let id = cadernos::criar(&s, "", Tipo::Infinita, Papel::Liso, 5)
            .unwrap()
            .id;
        assert_eq!(marca_da_tinta(&s, id), None);
        assert!(atrasados(&s).unwrap().is_empty());
        let l = lote(&[(1, 0, (5.0, 7.0)), (2, MARCA_TEXTO, (0.0, 0.0))]);
        cadernos::acrescentar_tinta(&s, id, &l).unwrap();
        let c = caminhos(&cadernos::ler_tinta(&s, id).unwrap()).unwrap();
        assert_eq!(c, [risco(1, 5.0, 7.0)]);

        assert_eq!(atrasados(&s).unwrap(), [id]);
        gravar(&s, id, marca_da_tinta(&s, id).unwrap(), vec![]).unwrap();
        assert!(atrasados(&s).unwrap().is_empty());
        cadernos::acrescentar_tinta(&s, id, &lote(&[(3, 0, (0.0, 0.0))])).unwrap();
        assert_eq!(atrasados(&s).unwrap(), [id]);
    }

    #[test]
    fn o_texto_digitado_entra_na_pesquisa_mesmo_sem_escrita_lida() {
        let (_d, s) = store();
        let c = cadernos::criar(&s, "", Tipo::Folhas, Papel::Liso, 5).unwrap();
        let digitar = |texto: &str| {
            let t = Texto {
                id: 1,
                x: 10.0,
                y: 20.0,
                largura: 300.0,
                altura: 60.0,
                tamanho: 20.0,
                cor: 0,
                negrito: false,
                texto: texto.into(),
            };
            textos::gravar(&s, c.id, vec![t]).unwrap();
        };
        digitar("Reunião de terça\nlevar o contrato e a cópia do contrato");
        let mut i = Indice::default();
        let r = i.procurar(&s, "contrato", None).unwrap();
        let lugares: Vec<_> = r[0]
            .lugares
            .iter()
            .map(|l| (l.linha.as_str(), l.caixa))
            .collect();
        let linha = "levar o contrato e a cópia do contrato";
        assert_eq!(lugares, [(linha, [10.0, 20.0, 310.0, 80.0])]);
        // a memória acompanha o arquivo
        digitar("outra coisa bem diferente");
        assert!(i.procurar(&s, "contrato", None).unwrap().is_empty());
        assert_eq!(i.procurar(&s, "diferente", None).unwrap().len(), 1);
    }

    #[test]
    fn escrever_num_lugar_so_muda_o_bloco_de_la() {
        // uma linha a cada 40, de y = 0 a 2000, com 5 traços cada
        let mut v: Vec<_> = (0..250)
            .map(|i| risco(i, f64::from(i % 5) * 30.0, f64::from(i / 5) * 40.0))
            .collect();
        let marcas = |v: &[Caminho]| -> Vec<String> {
            dividir(v.to_vec()).into_iter().map(|b| b.marca).collect()
        };
        let antes = marcas(&v);
        assert_eq!(antes.len(), 5);
        v.push(risco(900, 300.0, 410.0));
        let depois = marcas(&v);
        assert_eq!(antes.len(), depois.len());
        assert_eq!(antes.iter().zip(&depois).filter(|(a, b)| a != b).count(), 1);
        // dentro do bloco vale a ordem em que se escreveu
        let b = &dividir(v)[1];
        assert!(b.tracos.is_sorted_by_key(|t| t.id));
    }

    #[test]
    fn letra_de_outro_tamanho_vai_para_o_comum() {
        let v = |k: f64| -> Vec<Caminho> {
            (0..8)
                .map(|id| Caminho {
                    id,
                    pontos: vec![[0.0, 0.0], [20.0 * k, 30.0 * k]],
                })
                .collect()
        };
        assert!((escala_de_leitura(&v(1.0)) - 1.0).abs() < 1e-9);
        assert!((escala_de_leitura(&v(0.1)) - 10.0).abs() < 1e-9);
        assert!((escala_de_leitura(&v(10.0)) - 0.1).abs() < 1e-9);
        assert!((escala_de_leitura(&[]) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn linha_que_cruza_a_grade_fica_inteira_e_colunas_cheias_se_separam() {
        let v = vec![risco(1, 0.0, 390.0), risco(2, 20.0, 402.0)];
        assert_eq!(dividir(v).len(), 1);
        // duas colunas sem espaço livre entre as linhas
        let v: Vec<_> = (0..700u32)
            .map(|i| risco(i, f64::from(i % 2) * 900.0, f64::from(i) * 0.5))
            .collect();
        let b = dividir(v);
        assert_eq!(b.len(), 2);
        assert!(b.iter().all(|b| b.tracos.len() == 350));
        let torto = Caminho {
            id: 1,
            pontos: vec![[f64::NAN, 0.0]],
        };
        assert!(dividir(vec![torto]).is_empty());
    }

    #[test]
    fn arquivo_ilegivel_ou_de_outra_versao_e_refeito() {
        let (_d, s) = store();
        let id = caderno(&s, "", vec![linha("oi", 0.0, 0.0)]);
        assert!(ler(&s, id).is_some());
        for b in [&b"nada"[..], br#"{"version":99,"tinta":"","blocos":[]}"#] {
            std::fs::write(arquivo(&s, id), b).unwrap();
            assert!(ler(&s, id).is_none());
        }
        // o caderno que foi para a lixeira não volta
        cadernos::excluir(&s, id, 9).unwrap();
        assert!(gravar(&s, id, String::new(), vec![]).is_err());
        assert!(!cadernos::pasta(&s, id).exists());
    }

    #[test]
    fn acha_sem_acento_por_pedaco_e_por_palavras_seguidas() {
        let (_d, s) = store();
        caderno(
            &s,
            "",
            vec![linha("Alimentação do período: R$ 1000,00", 0.0, 0.0)],
        );
        for q in ["alimentacao", "PERÍODO", "aliment", "periodo R$", "1000"] {
            assert_eq!(achar(&s, q).len(), 1, "{q}");
        }
        for q in ["periodo alimentação", "", "?!", "1001", "o"] {
            assert!(achar(&s, q).is_empty(), "{q}");
        }
    }

    #[test]
    fn leitura_errada_ainda_e_achada_e_numero_nao_se_aproxima() {
        let (_d, s) = store();
        let l = Linha {
            texto: "O que são desperas vou pager 500".into(),
            palavras: vec![
                palavra("desperas", &[], 0.0, 0.0),
                palavra("pager", &["pagos", "pagar"], 60.0, 0.0),
                palavra("500", &["900"], 120.0, 0.0),
            ],
        };
        caderno(&s, "", vec![l]);
        let parecido = |q| achar(&s, q).first().map(|a| a.1);
        assert_eq!(parecido("despesas"), Some(true));
        assert_eq!(parecido("despesa"), Some(true));
        assert_eq!(parecido("pagar"), Some(false));
        assert_eq!(parecido("500"), Some(false));
        assert_eq!(parecido("900"), None);
        assert_eq!(parecido("bola"), None);
    }

    #[test]
    fn titulo_conta_e_as_certezas_vem_primeiro() {
        let (_d, s) = store();
        let parecido = caderno(&s, "", vec![linha("desperas", 0.0, 0.0)]);
        let certo = caderno(&s, "", vec![linha("despesas", 0.0, 0.0)]);
        let titulo = caderno(&s, "Despesas de maio", vec![]);
        caderno(&s, "Outro", vec![linha("nada", 0.0, 0.0)]);
        let mut i = Indice::default();
        let a = i.procurar(&s, "despesas", None).unwrap();
        assert_eq!(a.len(), 3);
        assert_eq!(a[2].caderno.id, parecido);
        assert!(a.iter().any(|a| a.caderno.id == titulo && a.no_titulo));
        let so = i.procurar(&s, "despesas", Some(certo)).unwrap();
        assert_eq!(so[0].lugares[0].caixa, [0.0, 0.0, 50.0, 20.0]);
        // o que mudou no disco é relido
        let novo = Lido {
            marca: "n".into(),
            linhas: vec![linha("outra coisa", 0.0, 0.0)],
        };
        gravar(&s, certo, "t2".into(), vec![novo]).unwrap();
        assert!(i.procurar(&s, "despesas", Some(certo)).unwrap().is_empty());
    }

    #[test]
    fn o_texto_sai_na_ordem_de_leitura() {
        let l = [
            linha("terceira", 0.0, 80.0),
            linha("R$ 500", 200.0, 42.0),
            linha("primeira", 0.0, 0.0),
            linha("Total:", 0.0, 40.0),
        ];
        assert_eq!(texto_de(&l), "primeira\nTotal: R$ 500\nterceira");
        assert_eq!(texto_de(&[]), "");
    }
}
