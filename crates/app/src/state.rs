// Estado compartilhado dos comandos (`tauri::State<AppState>`).
//
// Regras:
// - um `Mutex` por assunto, não um mutex gigante: comandos de assuntos
//   diferentes não esperam um pelo outro;
// - trave sempre por `crate::lock::lock` (ou `with_session`), nunca `unwrap()`;
// - nunca segure a trava durante I/O lento ou `await`: copie o que precisa,
//   solte, e só então grave em disco;
// - campo novo = uma linha aqui e uma em `new`; nada de literal gigante
//   espalhado (estado volátil usa `Mutex::default()`).

use crate::error::IpcResult;
use crate::lock::lock;
use app_core::{Session, Store};
use std::sync::Mutex;

pub struct AppState {
    pub store: Store,
    pub session: Mutex<Session>,
}

impl AppState {
    /// Carrega a sessão do disco. Uma sessão ilegível já vira vazia dentro do
    /// `Store`; um erro de I/O aqui não impede o app de abrir.
    pub fn new(store: Store) -> Self {
        let session = store.load_session().unwrap_or_else(|err| {
            eprintln!("não foi possível ler a sessão: {err}");
            Session::empty()
        });
        Self {
            store,
            session: Mutex::new(session),
        }
    }

    /// Roda `f` com a sessão travada. `f` deve ser curto e não fazer I/O.
    pub fn with_session<R>(&self, f: impl FnOnce(&mut Session) -> R) -> IpcResult<R> {
        let mut guard = lock(&self.session)?;
        Ok(f(&mut guard))
    }

    /// Grava no disco uma cópia da sessão atual (a trava é solta antes do I/O).
    pub fn persist_session(&self) -> IpcResult<()> {
        let snapshot = self.with_session(|s| s.clone())?;
        self.store.save_session(&snapshot)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> (tempfile::TempDir, AppState) {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(Store::open(dir.path()));
        (dir, state)
    }

    #[test]
    fn starts_with_an_empty_session() {
        let (_d, s) = state();
        assert_eq!(s.with_session(|x| x.clone()).unwrap(), Session::empty());
    }

    #[test]
    fn persist_session_survives_a_restart() {
        let (d, s) = state();
        s.with_session(|x| x.recent.push("a".into())).unwrap();
        s.persist_session().unwrap();
        let again = AppState::new(Store::open(d.path()));
        assert_eq!(
            again.with_session(|x| x.recent.clone()).unwrap(),
            vec!["a".to_string()]
        );
    }
}
