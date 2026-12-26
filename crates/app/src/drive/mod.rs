//! Google Drive como `Remoto` do motor de sincronização (`app_core::sincronizar`).
//!
//! - `oauth`: login de aplicativo instalado (PKCE, redirecionamento em 127.0.0.1) e renovação do token;
//! - `cofre`: onde o `refresh_token` fica (Gerenciador de Credenciais do Windows);
//! - `cliente`: a API de arquivos do Drive v3, com o escopo `drive.file`.
//!
//! Tudo aqui é bloqueante: quem chama roda em `spawn_blocking`. Os endereços vêm de `Config`, para
//! os testes falarem com um servidor falso (`fake.rs`).

pub mod cliente;
pub mod cofre;
pub mod http;
pub mod oauth;

#[cfg(test)]
mod fake;
#[cfg(test)]
mod testes;

/// ID de cliente do projeto do Google, posto na compilação (`FULLPEN_GOOGLE_CLIENT_ID`). Sem ele o
/// login não existe e a sincronização fica indisponível.
pub const CLIENT_ID: Option<&str> = option_env!("FULLPEN_GOOGLE_CLIENT_ID");
/// Em app instalado o "segredo" não é secreto, mas o Google o pede no cliente do tipo computador.
pub const CLIENT_SECRET: Option<&str> = option_env!("FULLPEN_GOOGLE_CLIENT_SECRET");

#[derive(Debug, Clone)]
pub struct Config {
    pub client_id: String,
    pub client_secret: Option<String>,
    pub auth_url: String,
    pub token_url: String,
    pub api_url: String,
    pub upload_url: String,
    /// Nome da pasta raiz no Meu Drive: o build de desenvolvimento usa outra.
    pub raiz_nome: String,
    /// Espera base entre tentativas de erro passageiro (429 e 5xx); zero nos testes.
    pub espera_ms: u64,
}

impl Config {
    /// `None` quando a compilação não trouxe o ID de cliente.
    pub fn google(dev: bool) -> Option<Self> {
        Some(Self {
            client_id: CLIENT_ID.filter(|s| !s.is_empty())?.to_string(),
            client_secret: CLIENT_SECRET.filter(|s| !s.is_empty()).map(str::to_string),
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token_url: "https://oauth2.googleapis.com/token".into(),
            api_url: "https://www.googleapis.com/drive/v3".into(),
            upload_url: "https://www.googleapis.com/upload/drive/v3".into(),
            raiz_nome: if dev { "FullPen (dev)" } else { "FullPen" }.into(),
            espera_ms: 1000,
        })
    }
}

/// Escopo pedido: só os arquivos que o próprio app cria.
pub const ESCOPO: &str = "https://www.googleapis.com/auth/drive.file";

pub mod servico;
