//! Um Drive falso em memória, num servidor HTTP em 127.0.0.1, para testar o cliente e o login sem
//! rede e sem conta. Entende só o que o cliente usa.

use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Item {
    pub id: String,
    pub meta: Value,
    pub conteudo: Vec<u8>,
    pub lixeira: bool,
}

#[derive(Default)]
pub struct Dados {
    pub itens: BTreeMap<String, Item>,
    pub proximo: u32,
    /// Tokens de acesso mais antigos que isto dão 401.
    pub geracao: u32,
    /// Quantas respostas 503 dar antes de funcionar.
    pub falhas: u32,
    pub pedidos: Vec<String>,
    pub tokens_pedidos: u32,
}

pub struct Fake {
    pub url: String,
    pub dados: Arc<Mutex<Dados>>,
}

pub fn md5(b: &[u8]) -> String {
    let h = b.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, x| {
        (h ^ u64::from(*x)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{h:016x}")
}

fn achar(h: &[u8], n: &[u8], de: usize) -> Option<usize> {
    h.get(de..)?
        .windows(n.len())
        .position(|w| w == n)
        .map(|p| p + de)
}

impl Fake {
    pub fn iniciar() -> Self {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        let dados = Arc::new(Mutex::new(Dados::default()));
        let d = dados.clone();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let d = d.clone();
                std::thread::spawn(move || atender(s, &d));
            }
        });
        Self { url, dados }
    }
}

fn atender(mut s: TcpStream, dados: &Mutex<Dados>) {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 65536];
    let (cab_fim, tam) = loop {
        let n = s.read(&mut tmp).unwrap_or(0);
        if n == 0 {
            return;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(f) = achar(&buf, b"\r\n\r\n", 0) {
            let cab = String::from_utf8_lossy(&buf[..f]).to_lowercase();
            let tam = cab
                .lines()
                .find_map(|l| l.strip_prefix("content-length:"))
                .and_then(|v| v.trim().parse::<usize>().ok())
                .unwrap_or(0);
            break (f + 4, tam);
        }
    };
    while buf.len() < cab_fim + tam {
        let n = s.read(&mut tmp).unwrap_or(0);
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    let cab = String::from_utf8_lossy(&buf[..cab_fim]).into_owned();
    let corpo = buf[cab_fim..].to_vec();
    let linha = cab.lines().next().unwrap_or("");
    let mut p = linha.split(' ');
    let (metodo, alvo) = (p.next().unwrap_or(""), p.next().unwrap_or(""));
    let (caminho, consulta) = alvo.split_once('?').unwrap_or((alvo, ""));
    let auth = cab
        .lines()
        .find_map(|l| {
            l.to_lowercase()
                .starts_with("authorization:")
                .then(|| l[14..].trim().to_string())
        })
        .unwrap_or_default();
    let tipo = cab
        .lines()
        .find_map(|l| {
            l.to_lowercase()
                .starts_with("content-type:")
                .then(|| l[13..].trim().to_string())
        })
        .unwrap_or_default();
    let (status, tipo_resp, resp) = {
        let mut d = dados.lock().unwrap();
        d.pedidos.push(format!("{metodo} {caminho}"));
        rotear(&mut d, metodo, caminho, consulta, &auth, &tipo, &corpo)
    };
    let cab = format!(
        "HTTP/1.1 {status} X\r\nContent-Type: {tipo_resp}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        resp.len()
    );
    let _ = s.write_all(cab.as_bytes());
    let _ = s.write_all(&resp);
}

/// Na lixeira ela mesma ou dentro de uma pasta que está (como no Drive).
fn na_lixeira(d: &Dados, i: &Item) -> bool {
    let mut atual = i;
    for _ in 0..32 {
        if atual.lixeira {
            return true;
        }
        match atual.meta["parents"][0]
            .as_str()
            .and_then(|p| d.itens.get(p))
        {
            Some(pai) => atual = pai,
            None => return false,
        }
    }
    false
}

fn json_resp(v: Value) -> (u16, String, Vec<u8>) {
    (200, "application/json".into(), v.to_string().into_bytes())
}

fn vazio(status: u16) -> (u16, String, Vec<u8>) {
    (status, "application/json".into(), b"{}".to_vec())
}

fn campo(f: &str, k: &str) -> Option<String> {
    f.split('&').find_map(|p| {
        p.split_once('=')
            .filter(|(n, _)| *n == k)
            .map(|(_, v)| v.to_string())
    })
}

fn rotear(
    d: &mut Dados,
    metodo: &str,
    caminho: &str,
    consulta: &str,
    auth: &str,
    tipo: &str,
    corpo: &[u8],
) -> (u16, String, Vec<u8>) {
    if caminho == "/token" {
        let f = String::from_utf8_lossy(corpo).into_owned();
        let ok = match campo(&f, "grant_type").as_deref() {
            Some("authorization_code") => {
                campo(&f, "code_verifier").is_some_and(|v| v.len() >= 43)
                    && campo(&f, "code").as_deref() == Some("codigo-ok")
            }
            Some("refresh_token") => campo(&f, "refresh_token").as_deref() == Some("rt-ok"),
            _ => false,
        };
        if !ok {
            return vazio(400);
        }
        d.tokens_pedidos += 1;
        let mut v = json!({"access_token": format!("at-{}", d.geracao), "expires_in": 3600});
        if campo(&f, "grant_type").as_deref() == Some("authorization_code") {
            v["refresh_token"] = json!("rt-ok");
        }
        return json_resp(v);
    }
    if auth != format!("Bearer at-{}", d.geracao) {
        return vazio(401);
    }
    if d.falhas > 0 {
        d.falhas -= 1;
        return vazio(503);
    }
    let sem_prefixo = caminho.strip_prefix("/upload").unwrap_or(caminho);
    let envio = caminho.starts_with("/upload");
    let resto = sem_prefixo.strip_prefix("/drive/v3/files").unwrap_or("");
    let id = resto.strip_prefix('/').map(str::to_string);
    let corpo_json = || serde_json::from_slice::<Value>(corpo).unwrap_or(json!({}));
    match (metodo, id.as_deref(), envio) {
        ("GET", None, _) => {
            let arr: Vec<Value> = d
                .itens
                .values()
                .filter(|i| !na_lixeira(d, i))
                .map(|i| {
                    let mut m = i.meta.clone();
                    m["id"] = json!(i.id);
                    if m["mimeType"] != "application/vnd.google-apps.folder" {
                        m["md5Checksum"] = json!(md5(&i.conteudo));
                    }
                    m
                })
                .collect();
            json_resp(json!({"files": arr}))
        }
        ("GET", Some(i), _) if consulta.contains("alt=media") => match d.itens.get(i) {
            Some(it) if !it.lixeira => {
                (200, "application/octet-stream".into(), it.conteudo.clone())
            }
            _ => vazio(404),
        },
        ("GET", Some(i), _) => match d.itens.get(i) {
            Some(it) if !na_lixeira(d, it) => {
                json_resp(json!({"id": i, "parents": it.meta["parents"]}))
            }
            _ => vazio(404),
        },
        ("POST", None, false) => {
            d.proximo += 1;
            let id = format!("f{}", d.proximo);
            d.itens.insert(
                id.clone(),
                Item {
                    id: id.clone(),
                    meta: corpo_json(),
                    conteudo: vec![],
                    lixeira: false,
                },
            );
            json_resp(json!({"id": id}))
        }
        ("PATCH", Some(i), false) => {
            let Some(it) = d.itens.get_mut(i) else {
                return vazio(404);
            };
            let c = corpo_json();
            if c["trashed"] == true {
                it.lixeira = true;
            }
            if let Some(n) = c.get("name") {
                it.meta["name"] = n.clone();
            }
            if let Some(novo) = campo(consulta, "addParents") {
                let tira = campo(consulta, "removeParents").unwrap_or_default();
                let mut pais: Vec<Value> = it.meta["parents"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|p| !tira.split(',').any(|t| p.as_str() == Some(t)))
                    .collect();
                pais.push(json!(novo));
                it.meta["parents"] = json!(pais);
            }
            json_resp(json!({"id": i}))
        }
        ("POST" | "PATCH", _, true) => {
            let Some(lim) = tipo.split("boundary=").nth(1) else {
                return vazio(400);
            };
            let marca = format!("--{lim}");
            let a = achar(corpo, marca.as_bytes(), 0).unwrap();
            let j0 = achar(corpo, b"\r\n\r\n", a).unwrap() + 4;
            let j1 = achar(corpo, format!("\r\n{marca}").as_bytes(), j0).unwrap();
            let meta: Value = serde_json::from_slice(&corpo[j0..j1]).unwrap_or(json!({}));
            let m0 = achar(corpo, b"\r\n\r\n", j1).unwrap() + 4;
            let m1 = achar(corpo, format!("\r\n{marca}--").as_bytes(), m0).unwrap();
            let conteudo = corpo[m0..m1].to_vec();
            let md = md5(&conteudo);
            match id {
                Some(i) => {
                    let Some(it) = d.itens.get_mut(&i) else {
                        return vazio(404);
                    };
                    if let Some(p) = meta.get("appProperties") {
                        it.meta["appProperties"] = p.clone();
                    }
                    it.conteudo = conteudo;
                    json_resp(json!({"id": i, "md5Checksum": md}))
                }
                None => {
                    d.proximo += 1;
                    let nid = format!("f{}", d.proximo);
                    d.itens.insert(
                        nid.clone(),
                        Item {
                            id: nid.clone(),
                            meta,
                            conteudo,
                            lixeira: false,
                        },
                    );
                    json_resp(json!({"id": nid, "md5Checksum": md}))
                }
            }
        }
        _ => vazio(404),
    }
}
