use std::path::{Path, PathBuf};

/// Erro do núcleo. Sem texto para o usuário: quem decide o que mostrar é a
/// interface (o app converte para um código estável, ver `IpcError` no app).
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("erro de I/O em {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("JSON inválido: {0}")]
    Json(#[from] serde_json::Error),
    #[error("não foi possível determinar o diretório de dados")]
    NoDataDir,
    #[error("não encontrado: {0}")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, Error>;

/// Anexa o caminho a um erro de I/O: `std::fs::read(&p).at(&p)?`.
pub trait IoContext<T> {
    fn at(self, path: &Path) -> Result<T>;
}

impl<T> IoContext<T> for std::io::Result<T> {
    fn at(self, path: &Path) -> Result<T> {
        self.map_err(|source| Error::Io {
            path: path.to_path_buf(),
            source,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn at_keeps_the_path() {
        let missing = Path::new("nao-existe.txt");
        let err = std::fs::read(missing).at(missing).unwrap_err();
        match err {
            Error::Io { path, .. } => assert_eq!(path, missing),
            other => panic!("esperava Io, veio {other:?}"),
        }
    }
}
