//! A API de arquivos do Drive v3 como `Remoto`.
//!
//! Desenho no Drive (`docs/architecture/sincronizacao.md`): uma pasta raiz (`Config::raiz_nome`),
//! dentro dela uma pasta por caderno (`<título> [<id curto>]`) e `pastas.json` solto na raiz. Cada
//! pasta e arquivo leva `appProperties.fullpenId` com o uuid do caderno (nulo para `pastas.json`),
//! porque a identidade é essa e não o nome, que a pessoa pode mudar.
//!
//! A `rev` de um arquivo é o `md5Checksum` do Drive. Itens na lixeira do Drive não existem para o
//! motor, e é isso que faz uma exclusão feita pelo Drive chegar ao app.

use super::Config;
use super::cofre::Cofre;
use super::oauth::{ErroLogin, Sessao};
use app_core::error::Error;
use app_core::sincronizar::{ID_PASTAS, Remoto};
use reqwest::blocking::Client;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

const PASTA: &str = "application/vnd.google-apps.folder";
const TENTATIVAS: u32 = 5;

pub type Resultado<T> = Result<T, Error>;

/// Erro de rede ou do Drive, sem prosa. Os prefixos são o contrato com `IpcError`.
pub fn erro(prefixo: &str, detalhe: impl std::fmt::Display) -> Error {
    Error::Invalid(format!("{prefixo}: {detalhe}"))
}

#[derive(Default)]
struct Cache {
    raiz: Option<String>,
    /// caderno -> id da pasta no Drive
    pastas: BTreeMap<Uuid, String>,
    /// (caderno, nome) -> id do arquivo no Drive
    arquivos: BTreeMap<(Uuid, String), String>,
}

pub struct Drive {
    cfg: Config,
    http: Client,
    sessao: Sessao,
    cofre: Arc<dyn Cofre>,
    cache: Mutex<Cache>,
}

impl Drive {
    pub fn novo(cfg: Config, cofre: Arc<dyn Cofre>, sessao: Sessao) -> Resultado<Self> {
        let http = Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| erro("rede", e))?;
        Ok(Self {
            cfg,
            http,
            sessao,
            cofre,
            cache: Mutex::default(),
        })
    }

    pub fn restaurar(cfg: Config, cofre: Arc<dyn Cofre>) -> Result<Self, ErroLogin> {
        let sessao = Sessao::restaurar(&cfg, cofre.as_ref())?;
        Self::novo(cfg, cofre, sessao).map_err(|e| ErroLogin::Rede(e.to_string()))
    }

    /// Faz o pedido com o token, uma renovação se vier 401 e espera crescente em 429 e 5xx.
    fn pedir(
        &self,
        f: impl Fn(&Client, &str) -> reqwest::blocking::RequestBuilder,
    ) -> Resultado<reqwest::blocking::Response> {
        let mut renovou = false;
        for tentativa in 0..TENTATIVAS {
            let token = self
                .sessao
                .token(&self.cfg, self.cofre.as_ref())
                .map_err(|e| match e {
                    ErroLogin::Rede(d) => erro("rede", d),
                    _ => erro("login", "sessão expirada"),
                })?;
            let r = f(&self.http, &token)
                .bearer_auth(&token)
                .send()
                .map_err(|e| erro("rede", e))?;
            let c = r.status().as_u16();
            match c {
                200..=299 => return Ok(r),
                401 if !renovou => {
                    renovou = true;
                    self.sessao
                        .renovar(&self.cfg, self.cofre.as_ref())
                        .map_err(|_| erro("login", "sessão expirada"))?;
                }
                401 => return Err(erro("login", "sessão expirada")),
                403 | 429 | 500..=599 if tentativa + 1 < TENTATIVAS => {
                    let ms = self.cfg.espera_ms << tentativa;
                    std::thread::sleep(Duration::from_millis(ms));
                }
                403 if corpo_diz(r, "storageQuotaExceeded") => {
                    return Err(erro("cota", "Drive cheio"));
                }
                _ => return Err(erro("drive", c)),
            }
        }
        Err(erro("drive", "tentativas esgotadas"))
    }

    fn json(
        &self,
        f: impl Fn(&Client, &str) -> reqwest::blocking::RequestBuilder,
    ) -> Resultado<Value> {
        self.pedir(f)?.json().map_err(|e| erro("drive", e))
    }

    /// Todos os arquivos do app que não estão na lixeira (o escopo já limita ao que ele criou).
    fn varrer(&self) -> Resultado<Vec<Value>> {
        let mut todos = Vec::new();
        let mut pagina: Option<String> = None;
        loop {
            let v = self.json(|h, _| {
                let mut r = h.get(format!("{}/files", self.cfg.api_url)).query(&[
                    ("q", "trashed = false"),
                    ("pageSize", "1000"),
                    (
                        "fields",
                        "nextPageToken,files(id,name,mimeType,parents,appProperties,md5Checksum)",
                    ),
                ]);
                if let Some(p) = &pagina {
                    r = r.query(&[("pageToken", p.as_str())]);
                }
                r
            })?;
            todos.extend(v["files"].as_array().cloned().unwrap_or_default());
            match v["nextPageToken"].as_str() {
                Some(p) => pagina = Some(p.to_string()),
                None => return Ok(todos),
            }
        }
    }

    fn raiz(&self, itens: &[Value]) -> Resultado<String> {
        if let Some(r) = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .raiz
            .clone()
        {
            return Ok(r);
        }
        let achada = itens
            .iter()
            .find(|i| {
                i["mimeType"] == PASTA
                    && i["name"] == self.cfg.raiz_nome
                    && i["appProperties"]["fullpenRaiz"] == "1"
            })
            .and_then(|i| i["id"].as_str().map(str::to_string));
        let id = match achada {
            Some(id) => id,
            None => self.criar_pasta(&self.cfg.raiz_nome, None, json!({"fullpenRaiz": "1"}))?,
        };
        self.cache.lock().map_err(|e| erro("interno", e))?.raiz = Some(id.clone());
        Ok(id)
    }

    fn criar_pasta(&self, nome: &str, pai: Option<&str>, props: Value) -> Resultado<String> {
        let mut corpo = json!({"name": nome, "mimeType": PASTA, "appProperties": props});
        if let Some(p) = pai {
            corpo["parents"] = json!([p]);
        }
        let v = self.json(|h, _| {
            h.post(format!("{}/files", self.cfg.api_url))
                .query(&[("fields", "id")])
                .json(&corpo)
        })?;
        v["id"]
            .as_str()
            .map(str::to_string)
            .ok_or_else(|| erro("drive", "resposta sem id"))
    }

    fn atualizar_cache(&self, itens: &[Value]) -> Resultado<()> {
        let raiz = self.raiz(itens)?;
        let mut c = self.cache.lock().map_err(|e| erro("interno", e))?;
        c.pastas.clear();
        c.arquivos.clear();
        c.pastas.insert(ID_PASTAS, raiz);
        for i in itens.iter().filter(|i| i["mimeType"] == PASTA) {
            if let (Some(id), Some(u)) = (i["id"].as_str(), uuid_de(i)) {
                c.pastas.insert(u, id.to_string());
            }
        }
        let pasta_para_caderno: BTreeMap<String, Uuid> =
            c.pastas.iter().map(|(u, p)| (p.clone(), *u)).collect();
        for i in itens.iter().filter(|i| i["mimeType"] != PASTA) {
            let (Some(id), Some(nome)) = (i["id"].as_str(), i["name"].as_str()) else {
                continue;
            };
            let pai = i["parents"][0]
                .as_str()
                .and_then(|p| pasta_para_caderno.get(p));
            if let Some(u) = pai {
                c.arquivos.insert((*u, nome.to_string()), id.to_string());
            }
        }
        Ok(())
    }

    fn enviar(
        &self,
        id_arquivo: Option<&str>,
        meta: &Value,
        bytes: &[u8],
    ) -> Resultado<(String, String)> {
        let limite = "fullpen-limite-5d1c";
        let mut corpo = Vec::with_capacity(bytes.len() + 512);
        corpo.extend_from_slice(format!("--{limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{limite}\r\nContent-Type: application/octet-stream\r\n\r\n").as_bytes());
        corpo.extend_from_slice(bytes);
        corpo.extend_from_slice(format!("\r\n--{limite}--").as_bytes());
        let tipo = format!("multipart/related; boundary={limite}");
        let url = match id_arquivo {
            Some(i) => format!("{}/files/{i}", self.cfg.upload_url),
            None => format!("{}/files", self.cfg.upload_url),
        };
        let v = self.json(|h, _| {
            let r = if id_arquivo.is_some() {
                h.patch(&url)
            } else {
                h.post(&url)
            };
            r.query(&[("uploadType", "multipart"), ("fields", "id,md5Checksum")])
                .header("Content-Type", &tipo)
                .body(corpo.clone())
        })?;
        let md5 = v["md5Checksum"]
            .as_str()
            .ok_or_else(|| erro("drive", "resposta sem md5"))?;
        let id = v["id"]
            .as_str()
            .ok_or_else(|| erro("drive", "resposta sem id"))?;
        Ok((id.to_string(), md5.to_string()))
    }
}

fn corpo_diz(r: reqwest::blocking::Response, marca: &str) -> bool {
    r.text().is_ok_and(|t| t.contains(marca))
}

fn uuid_de(item: &Value) -> Option<Uuid> {
    Uuid::parse_str(item["appProperties"]["fullpenId"].as_str()?).ok()
}

fn nome_da_pasta(titulo: &str, id: Uuid) -> String {
    let limpo: String = titulo
        .chars()
        .map(|c| {
            if "/\\:*?\"<>|".contains(c) || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect();
    let limpo = limpo.trim();
    let limpo = if limpo.is_empty() {
        "Sem título"
    } else {
        limpo
    };
    format!("{limpo} [{}]", &id.simple().to_string()[..8])
}

impl Remoto for Drive {
    fn listar(&self) -> app_core::Result<BTreeMap<Uuid, BTreeMap<String, String>>> {
        let itens = self.varrer()?;
        self.atualizar_cache(&itens)?;
        let c = self.cache.lock().map_err(|e| erro("interno", e))?;
        let por_id: BTreeMap<&str, &Value> = itens
            .iter()
            .filter_map(|i| Some((i["id"].as_str()?, i)))
            .collect();
        let mut out: BTreeMap<Uuid, BTreeMap<String, String>> = BTreeMap::new();
        for ((u, nome), id) in &c.arquivos {
            if let Some(md5) = por_id
                .get(id.as_str())
                .and_then(|i| i["md5Checksum"].as_str())
            {
                out.entry(*u)
                    .or_default()
                    .insert(nome.clone(), md5.to_string());
            }
        }
        Ok(out)
    }

    fn ler(&self, id: Uuid, nome: &str) -> app_core::Result<Vec<u8>> {
        let arq = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .get(&(id, nome.to_string()))
            .cloned()
            .ok_or_else(|| Error::NotFound(nome.into()))?;
        let r = self.pedir(|h, _| {
            h.get(format!("{}/files/{arq}", self.cfg.api_url))
                .query(&[("alt", "media")])
        })?;
        r.bytes().map(|b| b.to_vec()).map_err(|e| erro("rede", e))
    }

    fn gravar(&self, id: Uuid, nome: &str, bytes: &[u8]) -> app_core::Result<String> {
        let props = json!({"fullpenId": id.to_string()});
        let existente = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .get(&(id, nome.to_string()))
            .cloned();
        let (arq, md5) = match existente {
            Some(arq) => self.enviar(Some(&arq), &json!({"appProperties": props}), bytes)?,
            None => {
                let pasta = self.pasta_do_caderno(id, nome, bytes)?;
                self.enviar(
                    None,
                    &json!({"name": nome, "parents": [pasta], "appProperties": props}),
                    bytes,
                )?
            }
        };
        self.cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .insert((id, nome.to_string()), arq);
        // o nome da pasta acompanha o título, que mora no caderno.json
        if nome == "caderno.json" && id != ID_PASTAS {
            self.renomear_pasta(id, bytes)?;
        }
        Ok(md5)
    }

    fn excluir(&self, id: Uuid) -> app_core::Result<()> {
        let pasta = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .pastas
            .get(&id)
            .cloned();
        if let Some(p) = pasta {
            self.pedir(|h, _| {
                h.patch(format!("{}/files/{p}", self.cfg.api_url))
                    .json(&json!({"trashed": true}))
            })?;
            self.cache
                .lock()
                .map_err(|e| erro("interno", e))?
                .pastas
                .remove(&id);
        }
        Ok(())
    }
}

impl Drive {
    /// A pasta do caderno, criada se ainda não existe. O `caderno.json` dá o título dela; o motor
    /// o grava por último, então um arquivo antes dele leva um título provisório.
    fn pasta_do_caderno(&self, id: Uuid, nome: &str, bytes: &[u8]) -> Resultado<String> {
        if let Some(p) = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .pastas
            .get(&id)
            .cloned()
        {
            return Ok(p);
        }
        let raiz = self.raiz(&[])?;
        let titulo = if nome == "caderno.json" {
            serde_json::from_slice::<Value>(bytes)
                .ok()
                .and_then(|v| v["titulo"].as_str().map(str::to_string))
                .unwrap_or_default()
        } else {
            String::new()
        };
        let pasta = self.criar_pasta(
            &nome_da_pasta(&titulo, id),
            Some(&raiz),
            json!({"fullpenId": id.to_string()}),
        )?;
        self.cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .pastas
            .insert(id, pasta.clone());
        Ok(pasta)
    }

    fn renomear_pasta(&self, id: Uuid, caderno_json: &[u8]) -> Resultado<()> {
        let Some(pasta) = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .pastas
            .get(&id)
            .cloned()
        else {
            return Ok(());
        };
        let titulo = serde_json::from_slice::<Value>(caderno_json)
            .ok()
            .and_then(|v| v["titulo"].as_str().map(str::to_string))
            .unwrap_or_default();
        let nome = nome_da_pasta(&titulo, id);
        self.pedir(|h, _| {
            h.patch(format!("{}/files/{pasta}", self.cfg.api_url))
                .json(&json!({"name": nome}))
        })?;
        Ok(())
    }
}
