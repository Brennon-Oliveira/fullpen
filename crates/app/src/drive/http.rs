//! O cliente HTTP do Drive.
//!
//! No Android o `reqwest` verifica certificados pelo verificador da plataforma, que só funciona se
//! uma parte em Kotlin o tiver iniciado; sem isso `Client::new()` entra em pânico e o login e a
//! sincronização morrem. Lá lemos as raízes de confiança do próprio sistema
//! (`/apex/com.android.conscrypt/cacerts` e `/system/etc/security/cacerts`) e as damos ao `reqwest`.

use reqwest::blocking::{Client, ClientBuilder};

pub fn construtor() -> ClientBuilder {
    let b = Client::builder();
    #[cfg(target_os = "android")]
    {
        let certs = raizes_do_sistema();
        if !certs.is_empty() {
            return b.tls_certs_only(certs);
        }
    }
    b
}

#[cfg(target_os = "android")]
fn raizes_do_sistema() -> Vec<reqwest::Certificate> {
    let mut certs = Vec::new();
    for pasta in [
        "/apex/com.android.conscrypt/cacerts",
        "/system/etc/security/cacerts",
    ] {
        let Ok(dir) = std::fs::read_dir(pasta) else {
            continue;
        };
        for e in dir.flatten() {
            if let Ok(bytes) = std::fs::read(e.path())
                && let Ok(c) = reqwest::Certificate::from_pem(&bytes)
            {
                certs.push(c);
            }
        }
        if !certs.is_empty() {
            break;
        }
    }
    certs
}
