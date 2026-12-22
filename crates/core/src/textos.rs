//! Texto digitado na folha: o arquivo `textos` da pasta do caderno, em JSON e gravado inteiro.
//!
//! Fica fora do diário de tinta porque muda de outro jeito (poucos itens, reescritos por completo) e
//! porque um registro desconhecido no diário faria uma versão antiga do app dá-lo por corrompido.

use crate::atomic::write_atomic;
use crate::cadernos;
use crate::error::{Error, IoContext, Result};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use uuid::Uuid;

/// Versão do arquivo. Some 1 ao mudar o formato e trate a antiga em `ler`.
const VERSAO: u32 = 1;
/// O que a interface manda é entrada: um caderno não passa disto.
const BYTES_MAX: usize = 32 * 1024 * 1024;

/// Uma caixa de texto. Medidas em unidades do mundo; `x` e `y` são o canto superior esquerdo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Texto {
    pub id: u32,
    pub x: f64,
    pub y: f64,
    /// Onde a linha quebra.
    pub largura: f64,
    /// Medida pela interface, que é quem desenha.
    pub altura: f64,
    pub tamanho: f64,
    /// 0xRRGGBB.
    pub cor: u32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub negrito: bool,
    pub texto: String,
}

#[derive(Serialize, Deserialize)]
struct Arquivo {
    version: u32,
    itens: Vec<Texto>,
}

#[derive(Deserialize)]
struct SoVersao {
    version: u32,
}

pub(crate) fn arquivo(store: &Store, id: Uuid) -> PathBuf {
    cadernos::pasta(store, id).join("textos")
}

/// Os textos do caderno. Arquivo ilegível é guardado como `textos.corrupt`, e o resto do caderno
/// abre; de uma versão mais nova, é erro, para não ser sobrescrito.
pub fn ler(store: &Store, id: Uuid) -> Result<Vec<Texto>> {
    let path = arquivo(store, id);
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(Error::Io { path, source: e }),
    };
    if let Ok(v) = serde_json::from_slice::<SoVersao>(&bytes)
        && v.version > VERSAO
    {
        return Err(Error::Invalid(format!(
            "textos da versão {}, mais nova que a {VERSAO} deste app",
            v.version
        )));
    }
    if let Ok(a) = serde_json::from_slice::<Arquivo>(&bytes) {
        return Ok(a.itens);
    }
    std::fs::rename(&path, path.with_extension("corrupt")).at(&path)?;
    Ok(Vec::new())
}

/// Troca todos os textos do caderno.
pub fn gravar(store: &Store, id: Uuid, itens: Vec<Texto>) -> Result<()> {
    if !cadernos::pasta(store, id).join("caderno.json").exists() {
        return Err(Error::NotFound("caderno".into()));
    }
    let medida = |v: f64| v.is_finite() && v > 0.0;
    if !itens.iter().all(|t| {
        t.x.is_finite()
            && t.y.is_finite()
            && medida(t.largura)
            && medida(t.altura)
            && medida(t.tamanho)
    }) {
        return Err(Error::Invalid("medida de texto inválida".into()));
    }
    let bytes = serde_json::to_vec(&Arquivo {
        version: VERSAO,
        itens,
    })?;
    if bytes.len() > BYTES_MAX {
        return Err(Error::Invalid("texto demais num caderno".into()));
    }
    write_atomic(&arquivo(store, id), &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cadernos::{Papel, Tipo, criar};

    fn novo() -> (tempfile::TempDir, Store, Uuid) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        let id = criar(&s, "", Tipo::Folhas, Papel::Liso, 5).unwrap().id;
        (d, s, id)
    }

    fn texto(t: &str) -> Texto {
        Texto {
            id: 7,
            x: -10.5,
            y: 20.0,
            largura: 300.0,
            altura: 27.0,
            tamanho: 20.0,
            cor: 0x3b_5bdb,
            negrito: true,
            texto: t.into(),
        }
    }

    #[test]
    fn grava_le_e_conta_como_edicao() {
        let (_d, s, id) = novo();
        assert!(ler(&s, id).unwrap().is_empty());
        gravar(&s, id, vec![texto("Olá\nmundo")]).unwrap();
        assert_eq!(ler(&s, id).unwrap(), [texto("Olá\nmundo")]);
        assert!(cadernos::ler(&s, id).unwrap().alterado_em > 5);
        gravar(&s, id, vec![]).unwrap();
        assert!(ler(&s, id).unwrap().is_empty());
    }

    #[test]
    fn le_o_formato_da_versao_1() {
        let (_d, s, id) = novo();
        let json = r#"{"version":1,"itens":[{"id":3,"x":1,"y":2,"largura":100,"altura":27,"tamanho":20,"cor":0,"texto":"a"}]}"#;
        std::fs::write(arquivo(&s, id), json).unwrap();
        let t = ler(&s, id).unwrap();
        assert_eq!(
            (t[0].id, t[0].negrito, t[0].texto.as_str()),
            (3, false, "a")
        );
    }

    #[test]
    fn ilegivel_e_guardado_e_versao_nova_nao_e_tocada() {
        let (_d, s, id) = novo();
        std::fs::write(arquivo(&s, id), b"{quebrado").unwrap();
        assert!(ler(&s, id).unwrap().is_empty());
        let guardado = arquivo(&s, id).with_extension("corrupt");
        assert_eq!(std::fs::read(guardado).unwrap(), b"{quebrado");

        std::fs::write(arquivo(&s, id), br#"{"version":99,"coisas":[]}"#).unwrap();
        assert!(ler(&s, id).is_err());
        assert!(arquivo(&s, id).exists());
    }

    #[test]
    fn recusa_medida_invalida_e_caderno_que_nao_existe() {
        let (_d, s, id) = novo();
        let ruim = Texto {
            largura: f64::NAN,
            ..texto("a")
        };
        assert!(gravar(&s, id, vec![ruim]).is_err());
        assert!(matches!(
            gravar(&s, Uuid::new_v4(), vec![]),
            Err(Error::NotFound(_))
        ));
    }
}
