//! As pastas da biblioteca: `<raiz>/pastas.json`, com a lista delas e em qual está cada caderno.
//!
//! É só arrumação. O caderno não sabe da pasta dele, nada muda de lugar no disco, e mover não conta
//! como edição. Pasta excluída devolve o que tinha à de cima: nenhum caderno se perde. O que aponta
//! para uma pasta que não existe aparece na raiz.

use crate::atomic::write_atomic;
use crate::error::{Error, IoContext, Result};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use uuid::Uuid;

/// Versão do arquivo. Some 1 ao mudar o formato e trate a antiga em `ler`.
const VERSAO: u32 = 1;
pub const NOME_MAX: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pasta {
    pub id: Uuid,
    pub nome: String,
    /// A pasta que contém esta. Ausente: a raiz.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mae: Option<Uuid>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pastas {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    pub itens: Vec<Pasta>,
    /// Caderno e a pasta dele. Quem não está aqui fica na raiz.
    #[serde(default)]
    pub onde: BTreeMap<Uuid, Uuid>,
}

fn arquivo(store: &Store) -> PathBuf {
    store.root().join("pastas.json")
}

/// Arquivo ilegível é guardado como `pastas.corrupt`, e os cadernos aparecem na raiz; de uma versão
/// mais nova, é erro, para não ser sobrescrito.
pub fn ler(store: &Store) -> Result<Pastas> {
    let path = arquivo(store);
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Pastas::default()),
        Err(e) => return Err(Error::Io { path, source: e }),
    };
    let versao = serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| v.get("version")?.as_u64());
    if versao.is_some_and(|v| v > u64::from(VERSAO)) {
        return Err(Error::Invalid(format!(
            "pastas da versão {}, mais nova que a {VERSAO} deste app",
            versao.unwrap_or_default()
        )));
    }
    if let Ok(p) = serde_json::from_slice(&bytes) {
        return Ok(p);
    }
    std::fs::rename(&path, path.with_extension("corrupt")).at(&path)?;
    Ok(Pastas::default())
}

fn mudar(store: &Store, f: impl FnOnce(&mut Pastas) -> Result<()>) -> Result<Pastas> {
    let mut p = ler(store)?;
    f(&mut p)?;
    p.version = VERSAO;
    write_atomic(&arquivo(store), &serde_json::to_vec_pretty(&p)?)?;
    Ok(p)
}

fn limpar_nome(nome: &str) -> Result<String> {
    let nome = nome.trim();
    if nome.is_empty() || nome.chars().count() > NOME_MAX {
        return Err(Error::Invalid(format!(
            "o nome da pasta tem de 1 a {NOME_MAX} caracteres"
        )));
    }
    Ok(nome.to_string())
}

/// Grava as pastas como estão (a sincronização grava o que juntou).
pub fn gravar(store: &Store, pastas: &Pastas) -> Result<()> {
    mudar(store, |p| {
        *p = pastas.clone();
        Ok(())
    })
    .map(|_| ())
}

impl Pastas {
    /// Junta duas listas sem perder nada de nenhuma: as pastas das duas (a daqui vale quando a id
    /// repete) e o lugar de cada caderno (o daqui vale; o lá só entra se não há aqui). Mãe que não
    /// existe depois de juntar vira a raiz.
    pub fn unir(&self, outra: &Pastas) -> Pastas {
        let mut itens = self.itens.clone();
        for p in &outra.itens {
            if !itens.iter().any(|i| i.id == p.id) {
                itens.push(p.clone());
            }
        }
        let ids: Vec<Uuid> = itens.iter().map(|p| p.id).collect();
        for p in &mut itens {
            if p.mae.is_some_and(|m| !ids.contains(&m) || m == p.id) {
                p.mae = None;
            }
        }
        let mut onde = outra.onde.clone();
        onde.extend(self.onde.iter().map(|(c, p)| (*c, *p)));
        onde.retain(|_, p| ids.contains(p));
        Pastas {
            version: VERSAO,
            itens,
            onde,
        }
    }

    fn achar(&mut self, id: Uuid) -> Result<&mut Pasta> {
        self.itens
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or_else(|| Error::NotFound("pasta".into()))
    }

    fn conferir(&mut self, id: Option<Uuid>) -> Result<()> {
        id.map_or(Ok(()), |id| self.achar(id).map(|_| ()))
    }

    /// `id` é `raiz` ou está dentro dela, em qualquer nível.
    fn dentro(&self, id: Uuid, raiz: Uuid) -> bool {
        let mut atual = Some(id);
        // o limite é para um arquivo com volta não prender o app
        for _ in 0..=self.itens.len() {
            match atual {
                Some(a) if a == raiz => return true,
                Some(a) => atual = self.itens.iter().find(|p| p.id == a).and_then(|p| p.mae),
                None => return false,
            }
        }
        true
    }
}

pub fn criar(store: &Store, nome: &str, mae: Option<Uuid>) -> Result<Pastas> {
    let nome = limpar_nome(nome)?;
    mudar(store, |p| {
        p.conferir(mae)?;
        p.itens.push(Pasta {
            id: Uuid::new_v4(),
            nome,
            mae,
        });
        Ok(())
    })
}

pub fn renomear(store: &Store, id: Uuid, nome: &str) -> Result<Pastas> {
    let nome = limpar_nome(nome)?;
    mudar(store, |p| {
        p.achar(id)?.nome = nome;
        Ok(())
    })
}

/// Tira a pasta; o que havia nela passa para a de cima.
pub fn excluir(store: &Store, id: Uuid) -> Result<Pastas> {
    mudar(store, |p| {
        let mae = p.achar(id)?.mae;
        p.itens.retain(|x| x.id != id);
        for x in &mut p.itens {
            if x.mae == Some(id) {
                x.mae = mae;
            }
        }
        match mae {
            Some(m) => p
                .onde
                .values_mut()
                .filter(|v| **v == id)
                .for_each(|v| *v = m),
            None => p.onde.retain(|_, v| *v != id),
        }
        Ok(())
    })
}

/// Leva a pasta, com tudo dentro, para `mae` (`None`: a raiz). Nunca para dentro dela mesma.
pub fn mover(store: &Store, id: Uuid, mae: Option<Uuid>) -> Result<Pastas> {
    mudar(store, |p| {
        p.conferir(mae)?;
        if mae.is_some_and(|m| p.dentro(m, id)) {
            return Err(Error::Invalid("pasta dentro dela mesma".into()));
        }
        p.achar(id)?.mae = mae;
        Ok(())
    })
}

/// Põe o caderno na pasta (`None`: na raiz).
pub fn guardar(store: &Store, caderno: Uuid, pasta: Option<Uuid>) -> Result<Pastas> {
    mudar(store, |p| {
        p.conferir(pasta)?;
        match pasta {
            Some(x) => p.onde.insert(caderno, x),
            None => p.onde.remove(&caderno),
        };
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        (d, s)
    }

    fn nova(s: &Store, nome: &str, mae: Option<Uuid>) -> Uuid {
        criar(s, nome, mae).unwrap().itens.last().unwrap().id
    }

    #[test]
    fn cria_renomeia_e_guarda_caderno() {
        let (_d, s) = store();
        assert_eq!(ler(&s).unwrap(), Pastas::default());
        let a = nova(&s, " Faculdade ", None);
        let b = nova(&s, "Cálculo", Some(a));
        let c = Uuid::new_v4();
        guardar(&s, c, Some(b)).unwrap();
        renomear(&s, a, "Escola").unwrap();
        let p = ler(&s).unwrap();
        assert_eq!(
            (p.itens[0].nome.as_str(), p.itens[1].mae),
            ("Escola", Some(a))
        );
        assert_eq!(p.onde.get(&c), Some(&b));
        assert!(guardar(&s, c, None).unwrap().onde.is_empty());
        for ruim in ["", "  ", &"x".repeat(NOME_MAX + 1)] {
            assert!(criar(&s, ruim, None).is_err());
        }
        assert!(matches!(
            guardar(&s, c, Some(Uuid::new_v4())),
            Err(Error::NotFound(_))
        ));
    }

    #[test]
    fn excluir_devolve_o_conteudo_a_pasta_de_cima() {
        let (_d, s) = store();
        let a = nova(&s, "a", None);
        let b = nova(&s, "b", Some(a));
        let c = nova(&s, "c", Some(b));
        let caderno = Uuid::new_v4();
        guardar(&s, caderno, Some(b)).unwrap();
        let p = excluir(&s, b).unwrap();
        assert_eq!(p.onde.get(&caderno), Some(&a));
        assert_eq!(p.itens.iter().find(|x| x.id == c).unwrap().mae, Some(a));
        let p = excluir(&s, a).unwrap();
        assert!(p.onde.is_empty());
        assert_eq!(p.itens[0].mae, None);
    }

    #[test]
    fn pasta_nao_entra_nela_mesma() {
        let (_d, s) = store();
        let a = nova(&s, "a", None);
        let b = nova(&s, "b", Some(a));
        let c = nova(&s, "c", Some(b));
        for dentro in [a, b, c] {
            assert!(mover(&s, a, Some(dentro)).is_err());
        }
        assert_eq!(mover(&s, c, None).unwrap().itens[2].mae, None);
        assert_eq!(mover(&s, a, Some(c)).unwrap().itens[0].mae, Some(c));
    }

    #[test]
    fn le_a_versao_1_guarda_o_ilegivel_e_nao_toca_no_mais_novo() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        let json = format!(
            r#"{{"version":1,"itens":[{{"id":"{id}","nome":"a"}}],"onde":{{"{id}":"{id}"}}}}"#
        );
        std::fs::write(arquivo(&s), json).unwrap();
        let p = ler(&s).unwrap();
        assert_eq!((p.itens[0].mae, p.onde.len()), (None, 1));

        std::fs::write(arquivo(&s), b"{quebrado").unwrap();
        assert_eq!(ler(&s).unwrap(), Pastas::default());
        let guardado = arquivo(&s).with_extension("corrupt");
        assert_eq!(std::fs::read(guardado).unwrap(), b"{quebrado");

        std::fs::write(arquivo(&s), br#"{"version":9}"#).unwrap();
        assert!(criar(&s, "a", None).is_err());
        assert_eq!(std::fs::read(arquivo(&s)).unwrap(), br#"{"version":9}"#);
    }
}
