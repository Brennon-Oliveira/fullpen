//! O que a última sincronização deixou: por caderno e arquivo, o hash local e a `rev` do remoto.
//! Fica em `<raiz>/sync/estado.json`. Perdê-lo não perde texto: a primeira rodada seguinte trata
//! o que difere como conflito (cópia), nunca sobrescreve.

use crate::atomic::write_atomic;
use crate::error::{Error, IoContext, Result};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use uuid::Uuid;

const VERSAO: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Base {
    pub local: String,
    pub remoto: String,
}

impl Base {
    pub fn nova(local: String, remoto: &str) -> Self {
        Self {
            local,
            remoto: remoto.to_string(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Estado {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    cadernos: BTreeMap<Uuid, BTreeMap<String, Base>>,
    /// A arrumação (pastas e títulos) em que o app e o Drive concordaram da última vez.
    #[serde(default)]
    estrutura: super::Estrutura,
    /// Cadernos guardados em arquivo único: a `rev` do arquivo e a de cada parte dele, da última vez.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pacotes: BTreeMap<Uuid, super::pacote::Entrada>,
}

fn arquivo(store: &Store) -> PathBuf {
    store.root().join("sync").join("estado.json")
}

impl Estado {
    /// Ilegível vira `estado.corrupt` e recomeça vazio; de versão mais nova é erro.
    pub fn ler(store: &Store) -> Result<Self> {
        let path = arquivo(store);
        let bytes = match std::fs::read(&path) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(Error::Io { path, source: e }),
        };
        match serde_json::from_slice::<Self>(&bytes) {
            Ok(e) if e.version > VERSAO => Err(Error::Invalid("estado de versão mais nova".into())),
            Ok(e) => Ok(e),
            Err(_) => {
                let _ = std::fs::rename(&path, path.with_extension("corrupt"));
                Ok(Self::default())
            }
        }
    }

    pub fn gravar(&self, store: &Store) -> Result<()> {
        let path = arquivo(store);
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d).at(d)?;
        }
        let mut c = self.clone();
        c.version = VERSAO;
        write_atomic(&path, &serde_json::to_vec_pretty(&c)?)
    }

    pub fn base(&self, id: Uuid, nome: &str) -> Option<&Base> {
        self.cadernos.get(&id)?.get(nome)
    }

    pub fn estrutura(&self) -> &super::Estrutura {
        &self.estrutura
    }

    pub fn definir_estrutura(&mut self, e: super::Estrutura) {
        self.estrutura = e;
    }

    pub fn pacotes(&self) -> &BTreeMap<Uuid, super::pacote::Entrada> {
        &self.pacotes
    }

    pub fn definir_pacotes(&mut self, p: BTreeMap<Uuid, super::pacote::Entrada>) {
        self.pacotes = p;
    }

    pub fn ids(&self) -> Vec<Uuid> {
        self.cadernos.keys().copied().collect()
    }

    pub fn arquivos(&self, id: Uuid) -> Option<&BTreeMap<String, Base>> {
        self.cadernos.get(&id)
    }

    pub fn esquecer(&mut self, id: Uuid) {
        self.cadernos.remove(&id);
    }

    pub fn definir(&mut self, id: Uuid, nome: &str, base: Base) {
        self.cadernos
            .entry(id)
            .or_default()
            .insert(nome.to_string(), base);
    }
}
