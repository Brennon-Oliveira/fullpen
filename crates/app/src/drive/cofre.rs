//! Guarda o `refresh_token`. Nunca em `session.json` nem em arquivo da pasta de dados.

use std::sync::Mutex;

pub trait Cofre: Send + Sync {
    fn ler(&self) -> Option<String>;
    fn gravar(&self, valor: &str) -> Result<(), String>;
    fn apagar(&self);
}

/// Só na memória: nos testes, e fora do Windows, onde o app não é distribuído.
#[derive(Default)]
pub struct CofreMemoria(Mutex<Option<String>>);

impl Cofre for CofreMemoria {
    fn ler(&self) -> Option<String> {
        self.0.lock().ok()?.clone()
    }
    fn gravar(&self, valor: &str) -> Result<(), String> {
        *self.0.lock().map_err(|e| e.to_string())? = Some(valor.into());
        Ok(())
    }
    fn apagar(&self) {
        if let Ok(mut g) = self.0.lock() {
            *g = None;
        }
    }
}

/// Gerenciador de Credenciais do Windows. `servico` separa o app instalado do de desenvolvimento.
#[cfg(windows)]
pub struct CofreWindows {
    servico: String,
}

#[cfg(windows)]
impl CofreWindows {
    pub fn novo(servico: &str) -> Self {
        Self {
            servico: servico.into(),
        }
    }
    fn entrada(&self) -> Result<keyring::Entry, keyring::Error> {
        keyring::Entry::new(&self.servico, "google-drive")
    }
}

#[cfg(windows)]
impl Cofre for CofreWindows {
    fn ler(&self) -> Option<String> {
        self.entrada().ok()?.get_password().ok()
    }
    fn gravar(&self, valor: &str) -> Result<(), String> {
        self.entrada()
            .and_then(|e| e.set_password(valor))
            .map_err(|e| e.to_string())
    }
    fn apagar(&self) {
        if let Ok(e) = self.entrada() {
            let _ = e.delete_credential();
        }
    }
}
