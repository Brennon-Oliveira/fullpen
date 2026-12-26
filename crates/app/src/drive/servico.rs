//! O que a interface vê da sincronização: o estado e uma rodada completa. Sem Tauri, para testar.

use super::Config;
use super::cliente::Drive;
use super::cofre::Cofre;
use super::oauth::ErroLogin;
use app_core::Store;
use app_core::sincronizar::{Estado, Pacotes, Relatorio, sincronizar};
use serde::Serialize;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

/// Sufixo do título da cópia que um conflito cria.
pub const SUFIXO_CONFLITO: &str = "(conflito)";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "estado", rename_all = "snake_case")]
pub enum Status {
    /// Esta compilação não tem ID de cliente do Google.
    Indisponivel,
    Desligada,
    /// Ligada, mas sem login (nunca entrou, saiu ou o Google recusou o token).
    SemLogin,
    Ocioso {
        ultima: Option<u64>,
    },
    Sincronizando,
    /// `codigo`: `rede`, `login`, `cota`, `drive` ou `interno`.
    Erro {
        codigo: String,
    },
}

/// O que mudou no disco por causa de uma rodada: a interface refaz a biblioteca se houve algo.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct Mudou {
    pub subiu: usize,
    pub baixou: usize,
    pub conflitos: usize,
    pub para_lixeira: usize,
}

pub struct Servico {
    status: Mutex<Status>,
    rodando: AtomicBool,
    pub cofre: Arc<dyn Cofre>,
}

fn arquivo_ligada(store: &Store) -> std::path::PathBuf {
    store.root().join("sync").join("ligada")
}

pub fn ligada(store: &Store) -> bool {
    arquivo_ligada(store).is_file()
}

pub fn definir_ligada(store: &Store, ligar: bool) -> app_core::Result<()> {
    let p = arquivo_ligada(store);
    if ligar {
        app_core::write_atomic(&p, b"1")
    } else {
        match std::fs::remove_file(&p) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                Err(app_core::Error::Io { path: p, source: e })
            }
            _ => Ok(()),
        }
    }
}

fn codigo(e: &app_core::Error) -> String {
    match e {
        app_core::Error::Invalid(m) => m
            .split(':')
            .next()
            .filter(|c| ["rede", "login", "cota", "drive"].contains(c))
            .unwrap_or("interno")
            .into(),
        _ => "interno".into(),
    }
}

impl Servico {
    pub fn novo(cofre: Arc<dyn Cofre>) -> Self {
        Self {
            status: Mutex::new(Status::Desligada),
            rodando: AtomicBool::new(false),
            cofre,
        }
    }

    pub fn status(&self) -> Status {
        self.status
            .lock()
            .map(|s| s.clone())
            .unwrap_or(Status::Erro {
                codigo: "interno".into(),
            })
    }

    fn definir(&self, s: Status) -> Status {
        if let Ok(mut g) = self.status.lock() {
            *g = s.clone();
        }
        s
    }

    /// Estado de repouso, sem rede: o que a interface mostra antes da primeira rodada.
    pub fn repouso(&self, store: &Store, cfg: Option<&Config>) -> Status {
        self.definir(match cfg {
            None => Status::Indisponivel,
            Some(_) if !ligada(store) => Status::Desligada,
            Some(_) if self.cofre.ler().is_none() => Status::SemLogin,
            Some(_) => Status::Ocioso { ultima: None },
        })
    }

    /// Uma rodada. Duas ao mesmo tempo não existem: a segunda volta com o estado de agora.
    pub fn rodar(
        &self,
        store: &Store,
        cfg: Option<&Config>,
        agora_ms: u64,
        abertos: &[uuid::Uuid],
    ) -> (Status, Mudou) {
        let nada = Mudou::default();
        let Some(cfg) = cfg else {
            return (self.definir(Status::Indisponivel), nada);
        };
        if !ligada(store) {
            return (self.definir(Status::Desligada), nada);
        }
        if self.rodando.swap(true, Ordering::AcqRel) {
            return (self.status(), nada);
        }
        self.definir(Status::Sincronizando);
        let r = self.uma_rodada(store, cfg, agora_ms, abertos);
        self.rodando.store(false, Ordering::Release);
        match r {
            Ok(rel) => {
                let m = Mudou {
                    subiu: rel.subiu,
                    baixou: rel.baixou,
                    conflitos: rel.conflitos.len(),
                    para_lixeira: rel.para_lixeira.len(),
                };
                (
                    self.definir(Status::Ocioso {
                        ultima: Some(agora_ms),
                    }),
                    m,
                )
            }
            Err(s) => (self.definir(s), nada),
        }
    }

    fn uma_rodada(
        &self,
        store: &Store,
        cfg: &Config,
        agora_ms: u64,
        abertos: &[uuid::Uuid],
    ) -> Result<Relatorio, Status> {
        let drive = Drive::restaurar(cfg.clone(), self.cofre.clone()).map_err(|e| match e {
            ErroLogin::SemLogin | ErroLogin::Recusado => Status::SemLogin,
            _ => Status::Erro {
                codigo: "rede".into(),
            },
        })?;
        let mut estado = Estado::ler(store).map_err(|e| Status::Erro { codigo: codigo(&e) })?;
        let pacotes = Pacotes::novo(&drive, estado.pacotes().clone());
        let feito = sincronizar(
            store,
            &pacotes,
            &mut estado,
            SUFIXO_CONFLITO,
            agora_ms,
            abertos,
        );
        // o que se sabe dos pacotes vale mesmo se a rodada falhou no meio
        estado.definir_pacotes(pacotes.cache());
        let _ = estado.gravar(store);
        let (rel, falhas) = feito.map_err(|e| match codigo(&e).as_str() {
            "login" => Status::SemLogin,
            c => Status::Erro { codigo: c.into() },
        })?;
        // a falha de um caderno não esconde o sucesso dos outros, mas fica à vista
        match falhas.first() {
            Some((_, e)) => Err(Status::Erro { codigo: codigo(e) }),
            None => Ok(rel),
        }
    }
}
