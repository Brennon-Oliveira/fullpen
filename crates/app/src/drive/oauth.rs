//! Login de aplicativo instalado: abre o navegador do sistema na tela do Google, recebe o código num
//! servidor que só existe em 127.0.0.1 e o troca por tokens (PKCE, sem segredo na URL).

use super::cofre::Cofre;
use super::{Config, ESCOPO};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::{Duration, Instant};

/// Erro de login ou de rede. Sem prosa: o app o converte em código.
#[derive(Debug, PartialEq, Eq)]
pub enum ErroLogin {
    /// Não há refresh_token guardado: a pessoa precisa entrar de novo.
    SemLogin,
    /// A pessoa fechou ou recusou, ou o tempo acabou.
    Cancelado,
    /// O Google recusou o token guardado (revogado ou expirado).
    Recusado,
    Rede(String),
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
}

pub struct Verificador {
    pub verifier: String,
    pub desafio: String,
}

/// Verificador de 64 caracteres (dois UUID v4 aleatórios) e seu desafio S256.
pub fn pkce() -> Verificador {
    let verifier = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let desafio = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    Verificador { verifier, desafio }
}

fn codificar(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn decodificar(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if b.len() >= i + 3 => {
                let h = std::str::from_utf8(&b[i + 1..i + 3])
                    .ok()
                    .and_then(|h| u8::from_str_radix(h, 16).ok());
                if let Some(h) = h {
                    out.push(h);
                    i += 3;
                    continue;
                }
                out.push(b'%');
            }
            b'+' => out.push(b' '),
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Uma tentativa de login em andamento: o endereço para abrir no navegador e o servidor que espera.
pub struct Tentativa {
    pub url: String,
    retorno: Retorno,
    estado: String,
    verifier: String,
    redirect: String,
}

/// De onde vem a volta do navegador: um servidor em 127.0.0.1 (computador) ou o endereço do próprio
/// app, entregue pelo sistema (celular: `entregar`).
enum Retorno {
    Porta(TcpListener),
    Esquema(Receiver<String>),
}

/// Quem espera o endereço de volta no celular. Uma tentativa por vez: a nova troca a anterior.
static ENTREGA: Mutex<Option<Sender<String>>> = Mutex::new(None);

/// O sistema abriu o app por um endereço dele (`com.branaos.fullpen:/oauth2redirect?code=…`).
/// Devolve `true` se havia um login esperando por ele.
pub fn entregar(url: &str) -> bool {
    let Ok(g) = ENTREGA.lock() else { return false };
    g.as_ref()
        .is_some_and(|tx| tx.send(url.to_string()).is_ok())
}

/// O valor de um parâmetro da consulta de um endereço de volta.
pub fn parametro(url: &str, nome: &str) -> Option<String> {
    let consulta = url.split_once('?')?.1.split('#').next()?;
    consulta.split('&').find_map(|p| {
        p.split_once('=')
            .filter(|(n, _)| *n == nome)
            .map(|(_, v)| decodificar(v))
    })
}

/// Login do celular: o Google devolve para um endereço do próprio app (cliente do tipo Android, que
/// não aceita 127.0.0.1), e o sistema o entrega por `entregar`.
pub fn iniciar_esquema(cfg: &Config, redirect: &str) -> Tentativa {
    let (tx, rx) = channel();
    if let Ok(mut g) = ENTREGA.lock() {
        *g = Some(tx);
    }
    montar(cfg, redirect.to_string(), Retorno::Esquema(rx))
}

pub fn iniciar(cfg: &Config) -> Result<Tentativa, ErroLogin> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| ErroLogin::Rede(e.to_string()))?;
    let porta = listener
        .local_addr()
        .map_err(|e| ErroLogin::Rede(e.to_string()))?
        .port();
    let redirect = format!("http://127.0.0.1:{porta}");
    Ok(montar(cfg, redirect, Retorno::Porta(listener)))
}

fn montar(cfg: &Config, redirect: String, retorno: Retorno) -> Tentativa {
    let v = pkce();
    let estado = uuid::Uuid::new_v4().simple().to_string();
    let url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        cfg.auth_url,
        codificar(&cfg.client_id),
        codificar(&redirect),
        codificar(ESCOPO),
        v.desafio,
        estado
    );
    Tentativa {
        url,
        retorno,
        estado,
        verifier: v.verifier,
        redirect,
    }
}

const PAGINA: &str = "<!doctype html><meta charset=utf-8><title>FullPen</title><body style=\"font-family:sans-serif;margin:3em\"><h2>Pronto.</h2><p>Pode fechar esta janela e voltar ao FullPen.</p>";

impl Tentativa {
    /// Espera o navegador voltar. Confere o `state`; qualquer outro pedido (favicon, sondagem) é
    /// respondido e ignorado.
    pub fn aguardar(&self, limite: Duration) -> Result<String, ErroLogin> {
        let listener = match &self.retorno {
            Retorno::Porta(l) => l,
            Retorno::Esquema(rx) => return self.aguardar_esquema(rx, limite),
        };
        listener
            .set_nonblocking(true)
            .map_err(|e| ErroLogin::Rede(e.to_string()))?;
        let fim = Instant::now() + limite;
        while Instant::now() < fim {
            let Ok((mut s, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            };
            let _ = s.set_nonblocking(false);
            let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).into_owned();
            let alvo = req
                .lines()
                .next()
                .and_then(|l| l.split(' ').nth(1))
                .unwrap_or("");
            let consulta = alvo.split_once('?').map(|(_, q)| q).unwrap_or("");
            let par = |k: &str| {
                consulta.split('&').find_map(|p| {
                    p.split_once('=')
                        .filter(|(n, _)| *n == k)
                        .map(|(_, v)| decodificar(v))
                })
            };
            let _ = s.write_all(
                format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{PAGINA}", PAGINA.len())
                    .as_bytes(),
            );
            if par("state").as_deref() != Some(&self.estado) {
                continue;
            }
            return match (par("code"), par("error")) {
                (Some(c), _) => Ok(c),
                _ => Err(ErroLogin::Cancelado),
            };
        }
        Err(ErroLogin::Cancelado)
    }

    fn aguardar_esquema(
        &self,
        rx: &Receiver<String>,
        limite: Duration,
    ) -> Result<String, ErroLogin> {
        let fim = Instant::now() + limite;
        while let Some(resta) = fim.checked_duration_since(Instant::now()) {
            let Ok(url) = rx.recv_timeout(resta) else {
                break;
            };
            if parametro(&url, "state").as_deref() != Some(&self.estado) {
                continue;
            }
            return match parametro(&url, "code") {
                Some(c) => Ok(c),
                None => Err(ErroLogin::Cancelado),
            };
        }
        Err(ErroLogin::Cancelado)
    }

    pub fn trocar(
        &self,
        cfg: &Config,
        codigo: &str,
        cofre: &dyn Cofre,
    ) -> Result<Sessao, ErroLogin> {
        let mut f = vec![
            ("grant_type", "authorization_code".to_string()),
            ("code", codigo.to_string()),
            ("client_id", cfg.client_id.clone()),
            ("redirect_uri", self.redirect.clone()),
            ("code_verifier", self.verifier.clone()),
        ];
        if let Some(s) = &cfg.client_secret {
            f.push(("client_secret", s.clone()));
        }
        let t = pedir_token(cfg, &f)?;
        let refresh = t.refresh_token.clone().ok_or(ErroLogin::Recusado)?;
        cofre.gravar(&refresh).map_err(ErroLogin::Rede)?;
        Ok(Sessao::com(t.access_token, t.expires_in))
    }
}

fn pedir_token(cfg: &Config, form: &[(&str, String)]) -> Result<Tokens, ErroLogin> {
    let r = super::http::construtor()
        .build()
        .map_err(|e| ErroLogin::Rede(e.to_string()))?
        .post(&cfg.token_url)
        .form(form)
        .send()
        .map_err(|e| ErroLogin::Rede(e.to_string()))?;
    let status = r.status();
    if status.as_u16() == 400 || status.as_u16() == 401 {
        return Err(ErroLogin::Recusado);
    }
    if !status.is_success() {
        return Err(ErroLogin::Rede(format!("token: {status}")));
    }
    r.json().map_err(|e| ErroLogin::Rede(e.to_string()))
}

/// O token de acesso de agora (vale cerca de uma hora) e o jeito de renová-lo.
pub struct Sessao {
    atual: Mutex<(String, Instant)>,
}

impl Sessao {
    fn com(token: String, expira_em: Option<u64>) -> Self {
        // renova um minuto antes de vencer
        let vida = expira_em.unwrap_or(3000).saturating_sub(60);
        Self {
            atual: Mutex::new((token, Instant::now() + Duration::from_secs(vida))),
        }
    }

    /// Sessão a partir do refresh_token guardado.
    pub fn restaurar(cfg: &Config, cofre: &dyn Cofre) -> Result<Self, ErroLogin> {
        let s = Self {
            atual: Mutex::new((String::new(), Instant::now())),
        };
        s.renovar(cfg, cofre)?;
        Ok(s)
    }

    pub fn renovar(&self, cfg: &Config, cofre: &dyn Cofre) -> Result<(), ErroLogin> {
        let refresh = cofre.ler().ok_or(ErroLogin::SemLogin)?;
        let mut f = vec![
            ("grant_type", "refresh_token".to_string()),
            ("refresh_token", refresh),
            ("client_id", cfg.client_id.clone()),
        ];
        if let Some(s) = &cfg.client_secret {
            f.push(("client_secret", s.clone()));
        }
        let t = pedir_token(cfg, &f).inspect_err(|e| {
            if *e == ErroLogin::Recusado {
                cofre.apagar();
            }
        })?;
        let novo = Self::com(t.access_token, t.expires_in);
        if let (Ok(mut a), Ok(n)) = (self.atual.lock(), novo.atual.into_inner()) {
            *a = n;
        }
        Ok(())
    }

    /// O token, renovado se está para vencer.
    pub fn token(&self, cfg: &Config, cofre: &dyn Cofre) -> Result<String, ErroLogin> {
        let vencido = self
            .atual
            .lock()
            .map(|a| Instant::now() >= a.1)
            .unwrap_or(true);
        if vencido {
            self.renovar(cfg, cofre)?;
        }
        self.atual
            .lock()
            .map(|a| a.0.clone())
            .map_err(|e| ErroLogin::Rede(e.to_string()))
    }
}

#[cfg(test)]
mod testes_esquema {
    use super::*;

    // a entrega é uma só para o processo: os testes de login por esquema andam um de cada vez
    static SERIE: Mutex<()> = Mutex::new(());

    fn cfg() -> Config {
        Config {
            client_id: "id".into(),
            client_secret: None,
            auth_url: "https://exemplo/auth".into(),
            token_url: "https://exemplo/token".into(),
            api_url: String::new(),
            upload_url: String::new(),
            raiz_nome: "FullPen".into(),
            espera_ms: 0,
        }
    }

    #[test]
    fn parametro_le_a_consulta_e_decodifica() {
        let u = "com.branaos.fullpen:/oauth2redirect?state=ab&code=4%2F0AX#fim";
        assert_eq!(parametro(u, "code").as_deref(), Some("4/0AX"));
        assert_eq!(parametro(u, "state").as_deref(), Some("ab"));
        assert_eq!(parametro(u, "nada"), None);
    }

    #[test]
    fn login_por_esquema_recebe_o_codigo_pelo_endereco_do_app() {
        let _s = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        let t = iniciar_esquema(&cfg(), "com.branaos.fullpen:/oauth2redirect");
        assert!(
            t.url
                .contains("redirect_uri=com.branaos.fullpen%3A%2Foauth2redirect")
        );
        // um retorno de outra tentativa (state errado) é ignorado
        assert!(entregar(
            "com.branaos.fullpen:/oauth2redirect?state=outro&code=x"
        ));
        let certo = format!(
            "com.branaos.fullpen:/oauth2redirect?state={}&code=4%2Fabc",
            t.estado
        );
        assert!(entregar(&certo));
        assert_eq!(t.aguardar(Duration::from_secs(2)).as_deref(), Ok("4/abc"));
    }

    #[test]
    fn login_por_esquema_recusado_pela_pessoa_vira_cancelado() {
        let _s = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        let t = iniciar_esquema(&cfg(), "com.branaos.fullpen:/oauth2redirect");
        let url = format!(
            "com.branaos.fullpen:/oauth2redirect?state={}&error=access_denied",
            t.estado
        );
        assert!(entregar(&url));
        assert_eq!(
            t.aguardar(Duration::from_secs(2)),
            Err(ErroLogin::Cancelado)
        );
    }

    #[test]
    fn sem_retorno_o_tempo_acaba_em_cancelado() {
        let _s = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        let t = iniciar_esquema(&cfg(), "com.branaos.fullpen:/oauth2redirect");
        assert_eq!(
            t.aguardar(Duration::from_millis(100)),
            Err(ErroLogin::Cancelado)
        );
    }
}
