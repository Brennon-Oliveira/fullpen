//! A API de arquivos do Drive v3 como `Remoto`.
//!
//! Desenho no Drive (`docs/architecture/sincronizacao.md`): uma pasta raiz (`Config::raiz_nome`),
//! dentro dela as pastas da biblioteca (`appProperties.fullpenPasta`) e, em cada uma, um arquivo
//! por caderno (`<título> [<id curto>].fullpen`, um ZIP), mais `pastas.json` na raiz. O arquivo
//! leva `appProperties.fullpenId` com o uuid do caderno (nulo para `pastas.json`), porque a
//! identidade é essa e não o nome, que a pessoa pode mudar. Pastas de caderno do formato antigo
//! (uma pasta com vários arquivos) são convertidas em arquivo único na primeira leitura; a pasta
//! velha vai para a lixeira do Drive (recuperável), nunca é apagada.
//!
//! A `rev` de um arquivo é o `md5Checksum` do Drive. Itens na lixeira do Drive não existem para o
//! motor, e é isso que faz uma exclusão feita pelo Drive chegar ao app.

use super::Config;
use super::cofre::Cofre;
use super::oauth::{ErroLogin, Sessao};
use app_core::error::Error;
use app_core::sincronizar::{
    Armazem, Estrutura, ID_PASTAS, Item, Mudanca, empacotar, nome_seguro, sincronizavel,
};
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
    /// pasta da biblioteca -> id da pasta no Drive
    dirs: BTreeMap<Uuid, String>,
    /// caderno (ou `pastas.json`) -> id do arquivo no Drive
    arquivos: BTreeMap<Uuid, String>,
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
        let http = super::http::construtor()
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
        c.dirs.clear();
        c.arquivos.clear();
        for i in itens {
            let Some(id) = i["id"].as_str() else { continue };
            if i["mimeType"] == PASTA
                && let Some(u) = pasta_de(i)
            {
                c.dirs.insert(u, id.to_string());
            }
        }
        for i in arquivos_do_app(itens) {
            if let (Some(id), Some(u)) = (i["id"].as_str(), uuid_de(i)) {
                c.arquivos.entry(u).or_insert_with(|| id.to_string());
            }
        }
        c.raiz = Some(raiz);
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

/// Os arquivos de caderno (e o `pastas.json`) que valem: os que estão na raiz do app ou numa pasta
/// da biblioteca. O que sobrou dentro de uma pasta de caderno do formato antigo (já na lixeira do
/// Drive) não conta.
fn arquivos_do_app(itens: &[Value]) -> Vec<&Value> {
    let validas: std::collections::BTreeSet<&str> = itens
        .iter()
        .filter(|i| {
            i["mimeType"] == PASTA
                && (i["appProperties"]["fullpenRaiz"] == "1" || pasta_de(i).is_some())
        })
        .filter_map(|i| i["id"].as_str())
        .collect();
    itens
        .iter()
        .filter(|i| i["mimeType"] != PASTA && uuid_de(i).is_some())
        .filter(|i| {
            i["parents"][0]
                .as_str()
                .is_some_and(|p| validas.contains(p))
        })
        .collect()
}

fn uuid_de(item: &Value) -> Option<Uuid> {
    Uuid::parse_str(item["appProperties"]["fullpenId"].as_str()?).ok()
}

fn pasta_de(item: &Value) -> Option<Uuid> {
    Uuid::parse_str(item["appProperties"]["fullpenPasta"].as_str()?).ok()
}

fn nome_do_arquivo(titulo: &str, id: Uuid) -> String {
    format!(
        "{} [{}].fullpen",
        nome_seguro(titulo),
        &id.simple().to_string()[..8]
    )
}

/// O título que a pessoa vê no nome do arquivo: sem o ".fullpen" nem o " [id curto]" do fim, se
/// ainda estiverem lá.
fn titulo_do_nome(nome: &str) -> String {
    let n = nome.trim_end();
    let n = n.strip_suffix(".fullpen").unwrap_or(n);
    if let Some(sem) = n.strip_suffix(']')
        && let Some((resto, id)) = sem.rsplit_once(" [")
        && id.len() == 8
        && id.chars().all(|c| c.is_ascii_hexdigit())
    {
        return nome_seguro(resto);
    }
    nome_seguro(n)
}

impl Armazem for Drive {
    fn listar(&self) -> app_core::Result<BTreeMap<Uuid, String>> {
        let mut itens = self.varrer()?;
        if self.migrar(&itens)? {
            itens = self.varrer()?;
        }
        self.atualizar_cache(&itens)?;
        let mut out = BTreeMap::new();
        for i in arquivos_do_app(&itens) {
            if let (Some(u), Some(md5)) = (uuid_de(i), i["md5Checksum"].as_str()) {
                out.entry(u).or_insert_with(|| md5.to_string());
            }
        }
        Ok(out)
    }

    fn ler(&self, id: Uuid) -> app_core::Result<Vec<u8>> {
        let arq = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .get(&id)
            .cloned()
            .ok_or_else(|| Error::NotFound(id.to_string()))?;
        self.baixar(&arq)
    }

    fn gravar(&self, id: Uuid, bytes: &[u8]) -> app_core::Result<String> {
        let props = json!({"fullpenId": id.to_string()});
        let existente = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .get(&id)
            .cloned();
        let (arq, md5) = match existente {
            Some(arq) => self.enviar(Some(&arq), &json!({"appProperties": props}), bytes)?,
            None => {
                let raiz = self.raiz(&[])?;
                // o nome certo (título e pasta) vem da arrumação logo depois da rodada
                let nome = if id == ID_PASTAS {
                    "pastas.json".to_string()
                } else {
                    nome_do_arquivo("", id)
                };
                self.enviar(
                    None,
                    &json!({"name": nome, "parents": [raiz], "appProperties": props}),
                    bytes,
                )?
            }
        };
        self.cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .insert(id, arq);
        Ok(md5)
    }

    fn excluir(&self, id: Uuid) -> app_core::Result<()> {
        let arq = self
            .cache
            .lock()
            .map_err(|e| erro("interno", e))?
            .arquivos
            .get(&id)
            .cloned();
        if let Some(a) = arq {
            self.mudar(&a, &json!({"trashed": true}), None)?;
            self.cache
                .lock()
                .map_err(|e| erro("interno", e))?
                .arquivos
                .remove(&id);
        }
        Ok(())
    }

    fn estrutura(&self) -> app_core::Result<Estrutura> {
        let itens = self.varrer()?;
        self.atualizar_cache(&itens)?;
        let dirs: BTreeMap<&str, Uuid> = itens
            .iter()
            .filter(|i| i["mimeType"] == PASTA)
            .filter_map(|i| Some((i["id"].as_str()?, pasta_de(i)?)))
            .collect();
        // a pasta mãe; fora da árvore do app vale como a raiz (nada some por ter saído de lá)
        let mae = |i: &Value| i["parents"][0].as_str().and_then(|p| dirs.get(p).copied());
        let mut e = Estrutura::default();
        for i in &itens {
            let nome = i["name"].as_str().unwrap_or_default();
            if i["mimeType"] == PASTA
                && let Some(u) = pasta_de(i)
            {
                e.pastas.insert(
                    u,
                    Item {
                        nome: nome_seguro(nome),
                        mae: mae(i),
                    },
                );
            }
        }
        for i in arquivos_do_app(&itens) {
            if let Some(u) = uuid_de(i)
                && u != ID_PASTAS
            {
                let nome = i["name"].as_str().unwrap_or_default();
                e.cadernos.entry(u).or_insert(Item {
                    nome: titulo_do_nome(nome),
                    mae: mae(i),
                });
            }
        }
        Ok(e)
    }

    fn aplicar(&self, mudancas: &[Mudanca]) -> app_core::Result<()> {
        let raiz = self.raiz(&[])?;
        for m in mudancas {
            let (dir, arq) = {
                let c = self.cache.lock().map_err(|e| erro("interno", e))?;
                (c.dirs.clone(), c.arquivos.clone())
            };
            let pai = |mae: &Option<Uuid>| match mae {
                None => Some(raiz.clone()),
                Some(u) => dir.get(u).cloned(),
            };
            match m {
                Mudanca::CriarPasta { id, nome, mae } => {
                    let Some(p) = pai(mae) else { continue };
                    let nova =
                        self.criar_pasta(nome, Some(&p), json!({"fullpenPasta": id.to_string()}))?;
                    self.cache
                        .lock()
                        .map_err(|e| erro("interno", e))?
                        .dirs
                        .insert(*id, nova);
                }
                Mudanca::RenomearPasta { id, nome } => {
                    if let Some(d) = dir.get(id) {
                        self.mudar(d, &json!({"name": nome}), None)?;
                    }
                }
                Mudanca::MoverPasta { id, mae } => {
                    if let (Some(d), Some(p)) = (dir.get(id), pai(mae)) {
                        self.mudar(d, &json!({}), Some(&p))?;
                    }
                }
                Mudanca::MoverCaderno { id, pasta } => {
                    if let (Some(d), Some(p)) = (arq.get(id), pai(pasta)) {
                        self.mudar(d, &json!({}), Some(&p))?;
                    }
                }
                Mudanca::RenomearCaderno { id, titulo } => {
                    if let Some(d) = arq.get(id) {
                        self.mudar(d, &json!({"name": nome_do_arquivo(titulo, *id)}), None)?;
                    }
                }
                Mudanca::ExcluirPasta { id } => {
                    if let Some(d) = dir.get(id) {
                        self.mudar(d, &json!({"trashed": true}), None)?;
                        self.cache
                            .lock()
                            .map_err(|e| erro("interno", e))?
                            .dirs
                            .remove(id);
                    }
                }
            }
        }
        Ok(())
    }
}

impl Drive {
    fn baixar(&self, arq: &str) -> Resultado<Vec<u8>> {
        let r = self.pedir(|h, _| {
            h.get(format!("{}/files/{arq}", self.cfg.api_url))
                .query(&[("alt", "media")])
        })?;
        r.bytes().map(|b| b.to_vec()).map_err(|e| erro("rede", e))
    }

    /// Converte pastas de caderno do formato antigo em arquivo único. Devolve se mexeu em algo.
    fn migrar(&self, itens: &[Value]) -> Resultado<bool> {
        let velhas: Vec<&Value> = itens
            .iter()
            .filter(|i| i["mimeType"] == PASTA && pasta_de(i).is_none() && uuid_de(i).is_some())
            .collect();
        let mut mexeu = false;
        for pasta in velhas {
            let (Some(pid), Some(id)) = (pasta["id"].as_str(), uuid_de(pasta)) else {
                continue;
            };
            let ja_tem = arquivos_do_app(itens)
                .iter()
                .any(|i| uuid_de(i) == Some(id));
            if !ja_tem {
                let mut partes = BTreeMap::new();
                for f in itens
                    .iter()
                    .filter(|f| f["mimeType"] != PASTA && f["parents"][0].as_str() == Some(pid))
                {
                    let (Some(fid), Some(nome)) = (f["id"].as_str(), f["name"].as_str()) else {
                        continue;
                    };
                    if sincronizavel(nome) {
                        partes.insert(nome.to_string(), self.baixar(fid)?);
                    }
                }
                if partes.is_empty() {
                    continue;
                }
                let pacote = empacotar(&partes)?;
                let nome = format!("{}.fullpen", pasta["name"].as_str().unwrap_or("Sem título"));
                let pai = pasta["parents"][0].as_str().map(str::to_string);
                let pai = match pai {
                    Some(p) => p,
                    None => self.raiz(itens)?,
                };
                self.enviar(
                    None,
                    &json!({"name": nome, "parents": [pai], "appProperties": {"fullpenId": id.to_string()}}),
                    &pacote,
                )?;
            }
            // a pasta velha vai para a lixeira do Drive (a pessoa recupera de lá se quiser)
            self.mudar(pid, &json!({"trashed": true}), None)?;
            mexeu = true;
        }
        Ok(mexeu)
    }

    /// Muda nome, lixeira ou pasta mãe de um item. Para mover, olha onde ele está agora.
    fn mudar(&self, item: &str, corpo: &Value, novo_pai: Option<&str>) -> Resultado<()> {
        let remover = match novo_pai {
            Some(_) => {
                let v = self.json(|h, _| {
                    h.get(format!("{}/files/{item}", self.cfg.api_url))
                        .query(&[("fields", "parents")])
                })?;
                v["parents"].as_array().map(|p| {
                    p.iter()
                        .filter_map(|x| x.as_str())
                        .collect::<Vec<_>>()
                        .join(",")
                })
            }
            None => None,
        };
        self.pedir(|h, _| {
            let mut r = h
                .patch(format!("{}/files/{item}", self.cfg.api_url))
                .json(corpo);
            if let Some(p) = novo_pai {
                r = r.query(&[("addParents", p)]);
                if let Some(x) = &remover {
                    r = r.query(&[("removeParents", x.as_str())]);
                }
            }
            r
        })?;
        Ok(())
    }
}
