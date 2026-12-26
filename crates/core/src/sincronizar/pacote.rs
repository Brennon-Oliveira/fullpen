//! O caderno como um arquivo só no remoto.
//!
//! No Drive cada caderno é um único `<título> [id].fullpen`, que por dentro é um ZIP (abre em
//! qualquer programa) com as mesmas partes de antes: `caderno.json`, `tinta`, `textos`, `miniatura`
//! e `documento*.pdf`. O motor continua a decidir parte por parte (então mudar a vista num aparelho
//! e riscar no outro não vira conflito); `Pacotes` só faz o remoto de arquivos soltos que o motor
//! conhece falar com um remoto de arquivo único (`Armazem`): baixa o pacote quando ele mudou, e
//! sobe um pacote por caderno ao fim da rodada dele.
//!
//! `pastas.json` (id nulo) não é empacotado: vai como está.

use super::{ID_PASTAS, Remoto, hash, sincronizavel};
use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read, Write};
use uuid::Uuid;

/// Teto do que um pacote pode ter depois de aberto (defesa contra pacote malicioso).
const TETO_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
const TETO_PARTES: usize = 32;

/// O remoto que guarda um arquivo por caderno.
pub trait Armazem {
    /// Cada caderno e a `rev` do arquivo dele.
    fn listar(&self) -> Result<BTreeMap<Uuid, String>>;
    fn ler(&self, id: Uuid) -> Result<Vec<u8>>;
    /// Cria ou substitui e devolve a `rev` nova.
    fn gravar(&self, id: Uuid, bytes: &[u8]) -> Result<String>;
    fn excluir(&self, id: Uuid) -> Result<()>;
    fn estrutura(&self) -> Result<super::Estrutura>;
    fn aplicar(&self, mudancas: &[super::Mudanca]) -> Result<()>;
}

pub fn empacotar(partes: &BTreeMap<String, Vec<u8>>) -> Result<Vec<u8>> {
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        // data fixa: o mesmo conteúdo dá sempre os mesmos bytes, então o checksum do Drive só muda
        // quando o caderno muda de verdade
        .last_modified_time(zip::DateTime::default())
        .large_file(true);
    for (nome, b) in partes {
        z.start_file(nome.as_str(), o).map_err(invalido)?;
        z.write_all(b).map_err(|e| Error::Invalid(e.to_string()))?;
    }
    Ok(z.finish().map_err(invalido)?.into_inner())
}

pub fn desempacotar(bytes: &[u8]) -> Result<BTreeMap<String, Vec<u8>>> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(invalido)?;
    if z.len() > TETO_PARTES {
        return Err(Error::Invalid("pacote com partes demais".into()));
    }
    let mut out = BTreeMap::new();
    let mut total = 0_u64;
    for i in 0..z.len() {
        let f = z.by_index(i).map_err(invalido)?;
        let Ok(nome) = f.name().map(|n| n.to_string()) else {
            continue;
        };
        // só as partes conhecidas, sem caminho: o resto é ignorado
        if !f.is_file() || !sincronizavel(&nome) {
            continue;
        }
        let mut b = Vec::new();
        let limite = TETO_TOTAL - total;
        f.take(limite + 1)
            .read_to_end(&mut b)
            .map_err(|e| Error::Invalid(e.to_string()))?;
        total += b.len() as u64;
        if total > TETO_TOTAL {
            return Err(Error::Invalid("pacote grande demais".into()));
        }
        out.insert(nome, b);
    }
    Ok(out)
}

fn invalido(e: impl std::fmt::Display) -> Error {
    Error::Invalid(format!("pacote: {e}"))
}

/// O que se sabe de um pacote do remoto: a `rev` dele e a de cada parte, para não baixar de novo
/// o que não mudou.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entrada {
    pub rev: String,
    pub partes: BTreeMap<String, String>,
}

#[derive(Default)]
struct Interno {
    cache: BTreeMap<Uuid, Entrada>,
    carregados: BTreeMap<Uuid, BTreeMap<String, Vec<u8>>>,
    sujos: BTreeSet<Uuid>,
    /// pacotes que não abriram: nada é gravado por cima deles
    ilegiveis: BTreeSet<Uuid>,
}

pub struct Pacotes<'a> {
    a: &'a dyn Armazem,
    i: RefCell<Interno>,
}

fn partes_de(id: Uuid, bytes: Vec<u8>) -> Result<BTreeMap<String, Vec<u8>>> {
    if id == ID_PASTAS {
        return Ok(BTreeMap::from([("pastas.json".to_string(), bytes)]));
    }
    desempacotar(&bytes)
}

fn revs_de(partes: &BTreeMap<String, Vec<u8>>) -> BTreeMap<String, String> {
    partes.iter().map(|(n, b)| (n.clone(), hash(b))).collect()
}

impl<'a> Pacotes<'a> {
    pub fn novo(a: &'a dyn Armazem, cache: BTreeMap<Uuid, Entrada>) -> Self {
        Self {
            a,
            i: RefCell::new(Interno {
                cache,
                ..Interno::default()
            }),
        }
    }

    /// O que guardar no `Estado` para a próxima rodada.
    pub fn cache(&self) -> BTreeMap<Uuid, Entrada> {
        self.i.borrow().cache.clone()
    }

    fn carregar(&self, id: Uuid) -> Result<()> {
        if self.i.borrow().carregados.contains_key(&id) {
            return Ok(());
        }
        let conhecido = self.i.borrow().cache.contains_key(&id);
        let partes = if conhecido {
            partes_de(id, self.a.ler(id)?)?
        } else {
            BTreeMap::new()
        };
        self.i.borrow_mut().carregados.insert(id, partes);
        Ok(())
    }
}

impl Remoto for Pacotes<'_> {
    fn listar(&self) -> Result<BTreeMap<Uuid, BTreeMap<String, String>>> {
        let blobs = self.a.listar()?;
        let mut out = BTreeMap::new();
        for (id, rev) in &blobs {
            let em_cache = self
                .i
                .borrow()
                .cache
                .get(id)
                .filter(|e| &e.rev == rev)
                .map(|e| e.partes.clone());
            if let Some(p) = em_cache {
                out.insert(*id, p);
                continue;
            }
            match self.a.ler(*id).and_then(|b| partes_de(*id, b)) {
                Ok(partes) => {
                    let revs = revs_de(&partes);
                    let mut i = self.i.borrow_mut();
                    i.cache.insert(
                        *id,
                        Entrada {
                            rev: rev.clone(),
                            partes: revs.clone(),
                        },
                    );
                    i.carregados.insert(*id, partes);
                    i.ilegiveis.remove(id);
                    out.insert(*id, revs);
                }
                Err(Error::Invalid(m)) if m.starts_with("pacote") => {
                    // existe mas não abre: aparece sem partes e nada vai por cima dele
                    self.i.borrow_mut().ilegiveis.insert(*id);
                    out.insert(*id, BTreeMap::new());
                }
                Err(e) => return Err(e),
            }
        }
        self.i
            .borrow_mut()
            .cache
            .retain(|id, _| blobs.contains_key(id));
        Ok(out)
    }

    fn ler(&self, id: Uuid, nome: &str) -> Result<Vec<u8>> {
        self.carregar(id)?;
        self.i
            .borrow()
            .carregados
            .get(&id)
            .and_then(|p| p.get(nome))
            .cloned()
            .ok_or_else(|| Error::NotFound(nome.into()))
    }

    fn gravar(&self, id: Uuid, nome: &str, bytes: &[u8]) -> Result<String> {
        if self.i.borrow().ilegiveis.contains(&id) {
            return Err(Error::Invalid("pacote do remoto ilegível".into()));
        }
        self.carregar(id)?;
        let mut i = self.i.borrow_mut();
        i.carregados
            .entry(id)
            .or_default()
            .insert(nome.to_string(), bytes.to_vec());
        i.sujos.insert(id);
        Ok(hash(bytes))
    }

    fn fechar(&self, id: Uuid) -> Result<()> {
        if !self.i.borrow().sujos.contains(&id) {
            return Ok(());
        }
        let partes = self
            .i
            .borrow()
            .carregados
            .get(&id)
            .cloned()
            .unwrap_or_default();
        let blob = if id == ID_PASTAS {
            partes.get("pastas.json").cloned().unwrap_or_default()
        } else {
            empacotar(&partes)?
        };
        let rev = self.a.gravar(id, &blob)?;
        let mut i = self.i.borrow_mut();
        i.sujos.remove(&id);
        i.cache.insert(
            id,
            Entrada {
                rev,
                partes: revs_de(&partes),
            },
        );
        Ok(())
    }

    fn estrutura(&self) -> Result<super::Estrutura> {
        self.a.estrutura()
    }

    fn aplicar(&self, mudancas: &[super::Mudanca]) -> Result<()> {
        self.a.aplicar(mudancas)
    }

    fn excluir(&self, id: Uuid) -> Result<()> {
        if self.i.borrow().ilegiveis.contains(&id) {
            return Err(Error::Invalid("pacote do remoto ilegível".into()));
        }
        self.a.excluir(id)?;
        let mut i = self.i.borrow_mut();
        i.cache.remove(&id);
        i.carregados.remove(&id);
        i.sujos.remove(&id);
        Ok(())
    }
}
