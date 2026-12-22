use crate::app_info::{DATA_DIR_ENV, DATA_DIR_NAME};
use crate::atomic::write_atomic;
use crate::error::{Error, Result};
use crate::migrate::migrate_session;
use crate::model::Session;
use std::path::{Path, PathBuf};

/// Persistência em disco. Layout da pasta de dados:
///
/// ```text
/// <root>/session.json   estado do app (migrado por `version` ao carregar)
/// <root>/version        versão do app na última execução
/// <root>/<...>          o que cada contexto de negócio acrescentar (use `write_atomic`)
/// ```
#[derive(Debug, Clone)]
pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn open(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Diretório padrão do SO (`%APPDATA%\<DATA_DIR_NAME>` no Windows,
    /// `~/.local/share/<DATA_DIR_NAME>` no Linux). A variável `DATA_DIR_ENV`
    /// sobrescreve (útil em dev e em testes).
    pub fn open_default() -> Result<Self> {
        Self::open_default_named(DATA_DIR_NAME)
    }

    /// Como `open_default`, com outro nome de pasta: o build de desenvolvimento usa o seu, para nunca
    /// dividir dados com o app instalado. `DATA_DIR_ENV` ainda sobrescreve tudo.
    pub fn open_default_named(name: &str) -> Result<Self> {
        default_root(std::env::var_os(DATA_DIR_ENV), dirs::data_dir(), name).map(Self::open)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn session_path(&self) -> PathBuf {
        self.root.join("session.json")
    }

    fn version_path(&self) -> PathBuf {
        self.root.join("version")
    }

    // ---- sessão -----------------------------------------------------------

    /// Carrega a sessão. Sem arquivo, devolve uma vazia. Se o arquivo estiver
    /// ilegível, não for JSON, não migrar (por exemplo, versão mais nova que a
    /// do app) ou não tiver o formato esperado, ele é preservado como
    /// `session.json.corrupt` e o app começa com sessão vazia: um arquivo ruim
    /// nunca impede o app de abrir e nunca é apagado.
    pub fn load_session(&self) -> Result<Session> {
        let path = self.session_path();
        let bytes = match std::fs::read(&path) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Session::empty()),
            Err(e) => return Err(Error::Io { path, source: e }),
        };
        let parsed = serde_json::from_slice(&bytes)
            .map_err(Error::from)
            .and_then(migrate_session);
        match parsed {
            Ok(session) => Ok(session),
            Err(_) => {
                let _ = std::fs::rename(&path, path.with_extension("json.corrupt"));
                Ok(Session::empty())
            }
        }
    }

    pub fn save_session(&self, session: &Session) -> Result<()> {
        let json = serde_json::to_vec_pretty(session)?;
        write_atomic(&self.session_path(), &json)
    }

    // ---- versão em execução -------------------------------------------------

    /// A versão gravada na última execução (antes de `note_running_version`
    /// trocá-la).
    pub fn previous_version(&self) -> Option<String> {
        let v = std::fs::read_to_string(self.version_path()).ok()?;
        let v = v.trim();
        (!v.is_empty()).then(|| v.to_string())
    }

    /// Registra a versão em execução e diz se o app acabou de ser atualizado:
    /// a versão gravada da última execução é outra. Sem versão gravada, conta
    /// como atualização se já havia sessão; numa instalação nova, não.
    pub fn note_running_version(&self, version: &str) -> Result<bool> {
        let path = self.version_path();
        let previous = match std::fs::read_to_string(&path) {
            Ok(v) => Some(v.trim().to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(Error::Io { path, source: e }),
        };
        if previous.as_deref() == Some(version) {
            return Ok(false);
        }
        let used_before = previous.is_some() || self.session_path().exists();
        write_atomic(&path, version.as_bytes())?;
        Ok(used_before)
    }
}

/// Escolha da pasta de dados, sem ler o ambiente (testável).
fn default_root(
    over: Option<std::ffi::OsString>,
    base: Option<PathBuf>,
    name: &str,
) -> Result<PathBuf> {
    match over {
        Some(dir) => Ok(PathBuf::from(dir)),
        None => base.map(|b| b.join(name)).ok_or(Error::NoDataDir),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_root_uses_the_override_or_the_named_folder() {
        let base = Some(PathBuf::from("base"));
        assert_eq!(
            default_root(None, base.clone(), "x-dev").unwrap(),
            PathBuf::from("base").join("x-dev")
        );
        assert_eq!(
            default_root(Some("outra".into()), base, "x").unwrap(),
            PathBuf::from("outra")
        );
        assert!(matches!(
            default_root(None, None, "x"),
            Err(Error::NoDataDir)
        ));
    }
    use crate::model::CURRENT_VERSION;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path());
        (dir, store)
    }

    #[test]
    fn missing_session_is_empty() {
        let (_d, s) = store();
        assert_eq!(s.load_session().unwrap(), Session::empty());
    }

    #[test]
    fn roundtrip_session() {
        let (_d, s) = store();
        let mut session = Session::empty();
        session.recent.push("item".into());
        s.save_session(&session).unwrap();
        assert_eq!(s.load_session().unwrap(), session);
    }

    #[test]
    fn corrupt_session_is_preserved_and_ignored() {
        let (d, s) = store();
        std::fs::write(d.path().join("session.json"), b"{ lixo").unwrap();
        assert_eq!(s.load_session().unwrap(), Session::empty());
        assert!(d.path().join("session.json.corrupt").exists());
        assert!(!d.path().join("session.json").exists());
    }

    #[test]
    fn newer_session_is_preserved_not_overwritten() {
        let (d, s) = store();
        let body = format!(r#"{{"version": {}}}"#, CURRENT_VERSION + 1);
        std::fs::write(d.path().join("session.json"), body).unwrap();
        assert_eq!(s.load_session().unwrap(), Session::empty());
        assert!(d.path().join("session.json.corrupt").exists());
    }

    #[test]
    fn old_session_without_version_is_migrated() {
        let (d, s) = store();
        std::fs::write(d.path().join("session.json"), b"{}").unwrap();
        assert_eq!(s.load_session().unwrap().version, CURRENT_VERSION);
        assert!(!d.path().join("session.json.corrupt").exists());
    }

    #[test]
    fn previous_version_is_read_before_it_is_replaced() {
        let (_d, s) = store();
        assert_eq!(s.previous_version(), None);
        s.note_running_version("1.1.0").unwrap();
        assert_eq!(s.previous_version().as_deref(), Some("1.1.0"));
        s.note_running_version("2.0.0").unwrap();
        assert_eq!(s.previous_version().as_deref(), Some("2.0.0"));
    }

    #[test]
    fn running_version_detects_updates() {
        let (_d, s) = store();
        assert!(
            !s.note_running_version("0.3.0").unwrap(),
            "instalação nova não é atualização"
        );
        assert!(!s.note_running_version("0.3.0").unwrap(), "mesma versão");
        assert!(s.note_running_version("0.3.1").unwrap(), "versão nova");
        assert!(!s.note_running_version("0.3.1").unwrap());
    }

    #[test]
    fn running_version_without_record_counts_existing_session() {
        let (_d, s) = store();
        s.save_session(&Session::empty()).unwrap();
        assert!(s.note_running_version("0.3.0").unwrap());
    }
}
