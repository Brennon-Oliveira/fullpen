//! Abrir um arquivo `.fullpen` solto (o que a versão do navegador exporta) como caderno daqui.
//!
//! É o mesmo pacote que o Drive guarda (`sincronizar::pacote`): um ZIP com `caderno.json`, `tinta`,
//! `textos` e, se houver, `miniatura` e `documento*.pdf`. Abrir **nunca sobrescreve** nada: o arquivo
//! vira uma pasta nova em `cadernos/`. Se o caderno do arquivo já existe aqui (mesmo id, ou na
//! lixeira) e é igual, é ele que se abre; se existe e é diferente, o arquivo entra como cópia com id
//! novo, para não apagar o que se escreveu depois da exportação.

use crate::atomic::write_atomic;
use crate::cadernos::{self, Caderno, VERSAO_ATUAL};
use crate::error::{Error, IoContext, Result};
use crate::sincronizar::{desempacotar, sincronizavel};
use crate::store::Store;
use crate::tinta;
use std::collections::BTreeMap;
use std::io::Cursor;
use uuid::Uuid;

/// O caderno aberto e se ele já existia aqui, igual ao do arquivo.
pub struct Aberto {
    pub caderno: Caderno,
    pub ja_existia: bool,
}

/// O ZIP tem um `caderno.json`? Um `.sdocx` do Samsung Notes também é ZIP, então só os bytes
/// iniciais não bastam. Não lê as entradas, só o diretório.
pub fn eh_pacote(bytes: &[u8]) -> bool {
    zip::ZipArchive::new(Cursor::new(bytes)).is_ok_and(|mut z| z.by_name("caderno.json").is_ok())
}

fn existe_aqui(store: &Store, id: Uuid) -> bool {
    cadernos::pasta(store, id).exists()
        || cadernos::na_lixeira(store).iter().any(|(_, i, _)| *i == id)
}

fn iguais_ao_local(store: &Store, id: Uuid, partes: &BTreeMap<String, Vec<u8>>) -> bool {
    let dir = cadernos::pasta(store, id);
    partes.iter().all(|(nome, bytes)| {
        // a data de alteração do JSON muda sem o caderno mudar, então só o conteúdo importa
        if nome == "caderno.json" {
            return true;
        }
        std::fs::read(dir.join(nome)).is_ok_and(|l| &l == bytes)
    })
}

/// Cria o caderno do pacote. Se algo falhar, não sobra pasta pela metade.
pub fn importar_pacote(store: &Store, bytes: &[u8]) -> Result<Aberto> {
    let partes = desempacotar(bytes)?;
    let json = partes
        .get("caderno.json")
        .ok_or_else(|| Error::Invalid("pacote sem caderno.json".into()))?;
    let mut caderno: Caderno = serde_json::from_slice(json)
        .map_err(|e| Error::Invalid(format!("pacote: caderno.json ilegível ({e})")))?;
    if caderno.version > VERSAO_ATUAL {
        return Err(Error::Invalid(format!(
            "caderno da versão {}, mais nova que a {VERSAO_ATUAL} deste app",
            caderno.version
        )));
    }
    // a tinta tem de abrir: um pacote cortado não vira caderno
    if let Some(t) = partes.get("tinta") {
        tinta::validar(t)?;
    }

    if existe_aqui(store, caderno.id) {
        if cadernos::pasta(store, caderno.id).exists()
            && iguais_ao_local(store, caderno.id, &partes)
        {
            return Ok(Aberto {
                caderno: cadernos::ler(store, caderno.id)?,
                ja_existia: true,
            });
        }
        caderno.id = Uuid::new_v4();
    }
    caderno.titulo = caderno
        .titulo
        .trim()
        .chars()
        .take(cadernos::TITULO_MAX)
        .collect();
    // a origem só vale para PDF e nota importados: aqui o id é a identidade
    caderno.origem = None;

    let dir = cadernos::pasta(store, caderno.id);
    std::fs::create_dir_all(&dir).at(&dir)?;
    let gravar = || -> Result<()> {
        for (nome, b) in &partes {
            if nome != "caderno.json" && sincronizavel(nome) {
                write_atomic(&dir.join(nome), b)?;
            }
        }
        // o JSON por último: sem ele a pasta não conta como caderno
        cadernos::gravar_json(store, &caderno)
    };
    if let Err(e) = gravar() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(Aberto {
        caderno: cadernos::ler(store, caderno.id)?,
        ja_existia: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cadernos::{Papel, Tipo};
    use crate::sincronizar::empacotar;

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        (d, s)
    }

    /// O que a versão do navegador exporta (`ui/src/web/pacote.ts`): JSON de caderno, tinta só com o
    /// cabeçalho e textos.
    fn pacote(id: Uuid, titulo: &str, textos: &str) -> Vec<u8> {
        let json = format!(
            r#"{{"version":3,"id":"{id}","titulo":"{titulo}","criadoEm":5,"alteradoEm":9,"papel":"pontilhado","tipo":"infinita","cor":"escura"}}"#
        );
        let partes = BTreeMap::from([
            ("caderno.json".to_string(), json.into_bytes()),
            ("tinta".to_string(), b"FPTINTA1".to_vec()),
            ("textos".to_string(), textos.as_bytes().to_vec()),
        ]);
        empacotar(&partes).unwrap()
    }

    #[test]
    fn abre_o_pacote_como_caderno_novo_com_as_partes() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        let a = importar_pacote(&s, &pacote(id, "Aula", r#"{"version":1,"itens":[]}"#)).unwrap();
        assert!(!a.ja_existia);
        assert_eq!((a.caderno.id, a.caderno.titulo.as_str()), (id, "Aula"));
        assert_eq!(a.caderno.tipo, Tipo::Infinita);
        assert_eq!(a.caderno.papel, Papel::Pontilhado);
        assert!(cadernos::ler_tinta(&s, id).unwrap().is_empty());
        assert!(crate::textos::ler(&s, id).unwrap().is_empty());
        assert_eq!(cadernos::listar(&s).unwrap().len(), 1);
    }

    #[test]
    fn o_mesmo_arquivo_outra_vez_abre_o_que_ja_existe() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        let bytes = pacote(id, "Aula", r#"{"version":1,"itens":[]}"#);
        importar_pacote(&s, &bytes).unwrap();
        let b = importar_pacote(&s, &bytes).unwrap();
        assert!(b.ja_existia);
        assert_eq!(cadernos::listar(&s).unwrap().len(), 1);
    }

    #[test]
    fn arquivo_diferente_de_caderno_existente_vira_copia() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        let a = importar_pacote(&s, &pacote(id, "Aula", r#"{"version":1,"itens":[]}"#)).unwrap();
        let outro = pacote(id, "Aula", r#"{"version":1,"itens":[ ]}"#);
        let b = importar_pacote(&s, &outro).unwrap();
        assert!(!b.ja_existia);
        assert_ne!(b.caderno.id, a.caderno.id);
        // o original segue como estava
        assert_eq!(cadernos::ler(&s, id).unwrap().titulo, "Aula");
        assert_eq!(cadernos::listar(&s).unwrap().len(), 2);
    }

    #[test]
    fn caderno_na_lixeira_nao_e_reaproveitado_nem_sobrescrito() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        let bytes = pacote(id, "Aula", r#"{"version":1,"itens":[]}"#);
        importar_pacote(&s, &bytes).unwrap();
        cadernos::excluir(&s, id, 10).unwrap();
        let b = importar_pacote(&s, &bytes).unwrap();
        assert_ne!(b.caderno.id, id);
        assert!(cadernos::restaurar(&s, id).is_ok());
    }

    #[test]
    fn recusa_o_que_nao_e_pacote_de_caderno() {
        let (_d, s) = store();
        assert!(!eh_pacote(b"PK nada"));
        assert!(!eh_pacote(b"%PDF-1.4"));
        let sem_json = empacotar(&BTreeMap::from([(
            "tinta".to_string(),
            b"FPTINTA1".to_vec(),
        )]));
        assert!(!eh_pacote(&sem_json.unwrap()));
        // versão mais nova, tinta sem cabeçalho e JSON quebrado
        let id = Uuid::new_v4();
        let nova =
            format!(r#"{{"version":999,"id":"{id}","titulo":"x","criadoEm":1,"alteradoEm":1}}"#);
        for (json, tinta) in [
            (nova.as_str(), &b"FPTINTA1"[..]),
            ("{", &b"FPTINTA1"[..]),
            (
                r#"{"id":"3f2b1d9e-0000-4000-8000-000000000000","titulo":"x","criadoEm":1,"alteradoEm":1}"#,
                &b"lixo"[..],
            ),
        ] {
            let p = empacotar(&BTreeMap::from([
                ("caderno.json".to_string(), json.as_bytes().to_vec()),
                ("tinta".to_string(), tinta.to_vec()),
            ]))
            .unwrap();
            assert!(eh_pacote(&p));
            assert!(importar_pacote(&s, &p).is_err());
        }
        assert!(cadernos::listar(&s).unwrap().is_empty());
    }

    #[test]
    fn nome_de_parte_com_caminho_e_ignorado() {
        let (_d, s) = store();
        let id = Uuid::new_v4();
        let json =
            format!(r#"{{"version":3,"id":"{id}","titulo":"x","criadoEm":1,"alteradoEm":1}}"#);
        let p = empacotar(&BTreeMap::from([
            ("caderno.json".to_string(), json.into_bytes()),
            ("tinta".to_string(), b"FPTINTA1".to_vec()),
            ("../fora".to_string(), b"x".to_vec()),
        ]))
        .unwrap();
        importar_pacote(&s, &p).unwrap();
        assert!(!s.root().join("fora").exists());
    }

    /// Gerado pelo exportador da versão do navegador (`ui/src/web/pacote.ts`, `pacoteFullpen`) com
    /// dois traços e um texto: garante que os dois lados falam o mesmo formato.
    #[test]
    fn abre_o_arquivo_que_o_navegador_exporta() {
        let (_d, s) = store();
        let bytes = include_bytes!("../testdata/web.fullpen");
        assert!(eh_pacote(bytes));
        let a = importar_pacote(&s, bytes).unwrap();
        let c = &a.caderno;
        assert_eq!(c.id.to_string(), "5b0f7a3e-1c9d-4e8a-9a3b-2f6d8c1e4a70");
        assert_eq!((c.titulo.as_str(), c.tipo), ("Aula web", Tipo::Infinita));
        let tracos = tinta::dividir_tracos(&cadernos::ler_tinta(&s, c.id).unwrap())
            .unwrap()
            .len();
        assert_eq!(tracos, 2);
        let textos = crate::textos::ler(&s, c.id).unwrap();
        assert_eq!(textos.len(), 1);
        assert_eq!(textos[0].texto, "olá");
    }
}
