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

/// Celular: um arquivo na pasta privada do app (o Android isola essa pasta de qualquer outro app e a
/// cifra com a tela bloqueada). Fica fora de `session.json` e longe da pasta dos cadernos.
#[cfg(any(target_os = "android", target_os = "ios", test))]
pub struct CofreArquivo {
    caminho: std::path::PathBuf,
}

#[cfg(any(target_os = "android", target_os = "ios", test))]
impl CofreArquivo {
    pub fn novo(caminho: std::path::PathBuf) -> Self {
        Self { caminho }
    }
}

#[cfg(any(target_os = "android", target_os = "ios", test))]
impl Cofre for CofreArquivo {
    fn ler(&self) -> Option<String> {
        let t = std::fs::read_to_string(&self.caminho).ok()?;
        Some(t.trim().to_string()).filter(|t| !t.is_empty())
    }
    fn gravar(&self, valor: &str) -> Result<(), String> {
        if let Some(pai) = self.caminho.parent() {
            std::fs::create_dir_all(pai).map_err(|e| e.to_string())?;
        }
        let tmp = self.caminho.with_extension("tmp");
        std::fs::write(&tmp, valor).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.caminho).map_err(|e| e.to_string())
    }
    fn apagar(&self) {
        let _ = std::fs::remove_file(&self.caminho);
    }
}

#[cfg(test)]
mod testes_arquivo {
    use super::*;

    #[test]
    fn cofre_de_arquivo_guarda_le_e_apaga() {
        let d = tempfile::tempdir().unwrap();
        let c = CofreArquivo::novo(d.path().join("sub").join("drive.token"));
        assert_eq!(c.ler(), None);
        c.gravar("rt-1").unwrap();
        c.gravar("rt-2").unwrap();
        assert_eq!(c.ler().as_deref(), Some("rt-2"));
        c.apagar();
        assert_eq!(c.ler(), None);
    }
}
