//! Modelo persistido. Este arquivo é um MODELO: a `Session` mínima mostra o padrão
//! de campos que a versão futura do app pode ler sem quebrar. Os testes de
//! `store.rs` e `migrate.rs` usam `Session::empty()`, `Session::recent` e
//! `Session::version`: se renomear um deles, ajuste os testes.

use crate::windows::Workspace;
use serde::{Deserialize, Serialize};

/// Versão do formato da sessão. Some 1 ao mudar o formato e acrescente o passo
/// correspondente em `migrate.rs`.
pub const CURRENT_VERSION: u32 = 1;

/// Exemplo de campo de escolha do usuário. `#[serde(other)]` faz um valor que
/// esta versão não conhece (gravado por uma versão mais nova) virar `Unknown`
/// em vez de invalidar a sessão inteira. Em campos onde chutar é perigoso
/// (codificação de arquivo, por exemplo), NÃO use `other`: deixe estrito.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ViewMode {
    #[default]
    Standard,
    Compact,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Session {
    /// Versão do formato; `migrate.rs` leva arquivos antigos até `CURRENT_VERSION`.
    #[serde(default)]
    pub version: u32,
    /// Exemplo de lista: `default` aceita arquivo antigo sem o campo.
    #[serde(default)]
    pub recent: Vec<String>,
    /// Exemplo de opcional: `skip_serializing_if` mantém o arquivo enxuto.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_opened: Option<String>,
    #[serde(default)]
    pub view: ViewMode,
    /// Itens (abas) de todas as janelas; ver `windows.rs`.
    #[serde(default, skip_serializing_if = "Workspace::is_empty")]
    pub workspace: Workspace,
}

impl Session {
    pub fn empty() -> Self {
        Self {
            version: CURRENT_VERSION,
            recent: Vec::new(),
            last_opened: None,
            view: ViewMode::default(),
            workspace: Workspace::default(),
        }
    }
}

impl Default for Session {
    fn default() -> Self {
        Self::empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_view_mode_does_not_invalidate_the_session() {
        let s: Session = serde_json::from_str(r#"{"version":1,"view":"modo_futuro"}"#).unwrap();
        assert_eq!(s.view, ViewMode::Unknown);
    }

    #[test]
    fn missing_fields_take_defaults() {
        let s: Session = serde_json::from_str("{}").unwrap();
        assert!(s.recent.is_empty());
        assert_eq!(s.last_opened, None);
    }

    #[test]
    fn empty_options_are_not_serialized() {
        let json = serde_json::to_string(&Session::empty()).unwrap();
        assert!(!json.contains("last_opened"));
    }
}
