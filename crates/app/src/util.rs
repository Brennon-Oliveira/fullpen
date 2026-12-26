use crate::error::{IpcError, IpcResult};
use uuid::Uuid;

/// Esquemas que o app aceita abrir fora dele.
const ALLOWED_SCHEMES: &[&str] = &["http", "https", "mailto"];

pub fn parse_id(id: &str) -> IpcResult<Uuid> {
    Ok(Uuid::parse_str(id)?)
}

/// Confere a URL sem abrir nada: esquema permitido e sem espaço nem caractere
/// de controle. Separada de `open_url` para ser testada sem o sistema.
pub fn check_url(url: &str) -> IpcResult<()> {
    let scheme = url
        .split_once(':')
        .map(|(s, _)| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_SCHEMES.contains(&scheme.as_str()) {
        return Err(IpcError::unsupported_scheme(scheme));
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(IpcError::invalid(
            "a URL tem espaço ou caractere de controle",
        ));
    }
    Ok(())
}

/// Abre a URL no navegador padrão, depois de `check_url`. Chamado só pelo Rust:
/// o plugin opener não precisa de permissão em `capabilities` para isso.
#[cfg(desktop)]
pub fn open_url(_app: &tauri::AppHandle, url: &str) -> IpcResult<()> {
    check_url(url)?;
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(IpcError::internal)
}

/// No celular não há programa de linha de comando para abrir o link: quem abre é o plugin
/// (uma `Intent` do Android), pelo identificador dele.
#[cfg(mobile)]
pub fn open_url(app: &tauri::AppHandle, url: &str) -> IpcResult<()> {
    use tauri_plugin_opener::OpenerExt;
    check_url(url)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(IpcError::internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_id_accepts_a_uuid_and_refuses_text() {
        assert!(parse_id("67e55044-10b1-426f-9247-bb680e5fe0c8").is_ok());
        assert!(matches!(parse_id("nope"), Err(IpcError::Invalid { .. })));
    }

    #[test]
    fn allows_http_https_and_mailto() {
        for url in ["http://a.com", "HTTPS://a.com/x?y=1", "mailto:a@b.com"] {
            assert!(check_url(url).is_ok(), "{url}");
        }
    }

    #[test]
    fn refuses_other_schemes() {
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ftp://a.com",
            "semesquema",
        ] {
            assert!(
                matches!(check_url(url), Err(IpcError::UnsupportedScheme { .. })),
                "{url}"
            );
        }
    }

    #[test]
    fn refuses_whitespace_and_control_chars() {
        assert!(check_url("https://a.com/ b").is_err());
        assert!(check_url("https://a.com/\n").is_err());
    }
}
