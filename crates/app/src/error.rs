// Erro que cruza a ponte IPC. O Rust nunca devolve prosa para o usuário: devolve
// um `code` estável (e `params` com dados para interpolar). A interface traduz
// por `errors.<code>`. No JSON: `{ "code": "io", "params": { "path": "...", "detail": "..." } }`;
// variantes sem dados saem só com `code`.
//
// `detail` é texto técnico para log e diagnóstico, não para exibir.

use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "code", content = "params", rename_all = "snake_case")]
pub enum IpcError {
    Io {
        path: String,
        detail: String,
    },
    Json {
        detail: String,
    },
    Invalid {
        detail: String,
    },
    NotFound {
        what: String,
    },
    LockPoisoned,
    UnsupportedScheme {
        scheme: String,
    },
    NoDataDir,
    /// PDF com senha: o app não pede senha.
    PdfProtected,
    PdfInvalid {
        detail: String,
    },
    /// O `.sdocx` não abre ou não tem folha legível.
    NoteInvalid {
        detail: String,
    },
    /// O `.fullpen` não abre: partes que faltam, de uma versão mais nova ou danificado.
    PackageInvalid {
        detail: String,
    },
    /// Arquivo que não é PDF, nota do Samsung Notes nem caderno `.fullpen`.
    UnsupportedFile,
    /// O Windows não tem o reconhecimento de escrita à mão de nenhum idioma.
    HandwritingUnavailable,
    /// O login do Google falhou: `etapa` diz onde (`abrir`, `volta`, `troca`, `guardar`, `ligar`) e
    /// `detail` é o motivo técnico, mostrado ao lado para quem precisa dizer o que aconteceu.
    Login {
        etapa: String,
        detail: String,
    },
    Internal {
        detail: String,
    },
}

pub type IpcResult<T> = Result<T, IpcError>;

impl IpcError {
    pub fn io(path: impl AsRef<Path>, detail: impl ToString) -> Self {
        Self::Io {
            path: path.as_ref().display().to_string(),
            detail: detail.to_string(),
        }
    }

    pub fn invalid(detail: impl ToString) -> Self {
        Self::Invalid {
            detail: detail.to_string(),
        }
    }

    pub fn login(etapa: impl ToString, detail: impl ToString) -> Self {
        Self::Login {
            etapa: etapa.to_string(),
            detail: detail.to_string(),
        }
    }

    pub fn not_found(what: impl ToString) -> Self {
        Self::NotFound {
            what: what.to_string(),
        }
    }

    pub fn lock_poisoned() -> Self {
        Self::LockPoisoned
    }

    pub fn unsupported_scheme(scheme: impl ToString) -> Self {
        Self::UnsupportedScheme {
            scheme: scheme.to_string(),
        }
    }

    /// Falha inesperada de uma biblioteca (plugin, sistema). Sem código próprio
    /// de domínio: a interface mostra a mensagem genérica de `errors.internal`.
    pub fn internal(detail: impl ToString) -> Self {
        Self::Internal {
            detail: detail.to_string(),
        }
    }
}

impl std::fmt::Display for IpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for IpcError {}

impl From<app_core::Error> for IpcError {
    fn from(err: app_core::Error) -> Self {
        match err {
            app_core::Error::Io { path, source } => Self::io(path, source),
            app_core::Error::Json(e) => Self::Json {
                detail: e.to_string(),
            },
            app_core::Error::NoDataDir => Self::NoDataDir,
            app_core::Error::NotFound(what) => Self::NotFound { what },
            app_core::Error::Invalid(detail) => Self::Invalid { detail },
        }
    }
}

impl From<uuid::Error> for IpcError {
    fn from(err: uuid::Error) -> Self {
        Self::invalid(err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn serializes_with_code_and_params() {
        let v = serde_json::to_value(IpcError::not_found("item")).unwrap();
        assert_eq!(
            v,
            json!({ "code": "not_found", "params": { "what": "item" } })
        );
    }

    #[test]
    fn unit_variant_has_only_code() {
        let v = serde_json::to_value(IpcError::lock_poisoned()).unwrap();
        assert_eq!(v, json!({ "code": "lock_poisoned" }));
    }

    #[test]
    fn codes_are_snake_case() {
        let v = serde_json::to_value(IpcError::unsupported_scheme("ftp")).unwrap();
        assert_eq!(v["code"], "unsupported_scheme");
        let v = serde_json::to_value(IpcError::NoDataDir).unwrap();
        assert_eq!(v["code"], "no_data_dir");
    }

    #[test]
    fn core_error_converts_keeping_the_path() {
        let core = app_core::Error::Io {
            path: "pasta/arquivo.json".into(),
            source: std::io::Error::other("falhou"),
        };
        match IpcError::from(core) {
            IpcError::Io { path, .. } => assert!(path.ends_with("arquivo.json")),
            other => panic!("esperava Io, veio {other:?}"),
        }
    }

    #[test]
    fn core_not_found_converts_to_not_found() {
        let e: IpcError = app_core::Error::NotFound("x".into()).into();
        assert_eq!(e, IpcError::not_found("x"));
    }
}
