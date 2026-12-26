//! Sincronização dos cadernos com um armazenamento remoto (o Google Drive, ver
//! `docs/architecture/sincronizacao.md`). Aqui só há regra, sem rede: quem fala com o Drive
//! implementa `Remoto`.
//!
//! Por arquivo, três lados: o local agora, o que o remoto tinha na última sincronização (`Base`)
//! e o remoto agora. Só um lado mudou: copia para o outro. Os dois mudaram para conteúdos
//! diferentes: **conflito**, e nada se perde: o caderno do remoto vira outro caderno local
//! (`conflito`) e o local segue como estava, subindo no lugar do original.

mod estado;
mod estrutura;
mod pacote;
#[cfg(test)]
mod testes;

pub use estado::{Base, Estado};
pub use estrutura::{Estrutura, Item, Mudanca, nome_seguro};
pub use pacote::{Armazem, Pacotes, desempacotar, empacotar};

use crate::atomic::write_atomic;
use crate::cadernos::{self, Caderno, VERSAO_ATUAL};
use crate::error::{Error, IoContext, Result};
use crate::pastas;
use crate::store::Store;
use std::collections::BTreeMap;
use uuid::Uuid;

/// O que o motor precisa do lado de lá. `rev` é um texto opaco que muda quando o conteúdo muda
/// (no Drive, o `md5Checksum`).
pub trait Remoto {
    /// Cadernos que existem e, de cada um, os arquivos com a `rev` atual.
    fn listar(&self) -> Result<BTreeMap<Uuid, BTreeMap<String, String>>>;
    fn ler(&self, id: Uuid, nome: &str) -> Result<Vec<u8>>;
    /// Cria ou substitui o arquivo e devolve a `rev` nova.
    fn gravar(&self, id: Uuid, nome: &str, bytes: &[u8]) -> Result<String>;
    /// A arrumação de agora no remoto: pastas da biblioteca e, de cada caderno, título e pasta.
    /// Itens cuja pasta o app não conhece ficam de fora.
    fn estrutura(&self) -> Result<Estrutura>;
    /// Deixa o remoto como pedido, na ordem dada.
    fn aplicar(&self, mudancas: &[Mudanca]) -> Result<()>;
    /// Termina o que foi gravado do caderno `id` nesta rodada (um remoto que guarda o caderno num
    /// arquivo só o grava aqui, uma vez). Sem nada a fazer por padrão.
    fn fechar(&self, _id: Uuid) -> Result<()> {
        Ok(())
    }
    /// Manda o caderno para a lixeira do remoto (recuperável lá). Nunca apaga de vez.
    fn excluir(&self, id: Uuid) -> Result<()>;
}

/// As pastas da biblioteca viajam como um "caderno" de id nula, com o arquivo `pastas.json`.
pub const ID_PASTAS: Uuid = Uuid::nil();
const ARQ_PASTAS: &str = "pastas.json";

/// O que uma rodada fez. Contagens e ids, nunca texto para o usuário.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Relatorio {
    pub subiu: usize,
    pub baixou: usize,
    /// `(caderno original, cópia criada com a versão do remoto)`.
    pub conflitos: Vec<(Uuid, Uuid)>,
    /// Cadernos gravados por uma versão mais nova do app: não são tocados.
    pub versao_nova: Vec<Uuid>,
    /// Cadernos que a pessoa excluiu no outro aparelho e foram para a lixeira daqui.
    pub para_lixeira: Vec<Uuid>,
    /// Cadernos excluídos aqui e mandados à lixeira do remoto.
    pub excluidos_no_remoto: Vec<Uuid>,
    /// Cadernos abertos na tela com mudança a baixar: ficam para quando fecharem.
    pub adiados: Vec<Uuid>,
}

/// Identifica o conteúdo de um arquivo local: FNV-1a de 64 bits e tamanho. Não serve crc32: o diário
/// de tinta termina cada registro com o próprio crc, e o crc de uma mensagem seguida do seu crc é
/// sempre o mesmo número.
pub fn hash(bytes: &[u8]) -> String {
    let h = bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{h:016x}-{}", bytes.len())
}

/// Os arquivos de um caderno que viajam. `escrita` não: é refeita em cada aparelho.
pub fn sincronizavel(nome: &str) -> bool {
    matches!(nome, "caderno.json" | "tinta" | "textos" | "miniatura")
        || (nome.starts_with("documento") && nome.ends_with(".pdf"))
}

fn nomes_locais(store: &Store, id: Uuid) -> Result<Vec<String>> {
    let dir = cadernos::pasta(store, id);
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).at(&dir)?.flatten() {
        if let Some(n) = e.file_name().to_str()
            && sincronizavel(n)
            && e.path().is_file()
        {
            out.push(n.to_string());
        }
    }
    out.sort();
    Ok(out)
}

fn ler_local(store: &Store, id: Uuid, nome: &str) -> Result<Option<Vec<u8>>> {
    let p = cadernos::pasta(store, id).join(nome);
    match std::fs::read(&p) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(Error::Io { path: p, source: e }),
    }
}

/// O que veio do remoto só entra se for do formato: nada de gravar lixo por cima do caderno.
fn conferir(nome: &str, bytes: &[u8]) -> Result<()> {
    match nome {
        "caderno.json" => {
            let c: Caderno = serde_json::from_slice(bytes)?;
            if c.version > VERSAO_ATUAL {
                return Err(Error::Invalid("caderno de versão mais nova".into()));
            }
        }
        "tinta" if !bytes.is_empty() && !bytes.starts_with(crate::tinta::MAGICO) => {
            return Err(Error::Invalid("tinta que não é um diário".into()));
        }
        _ => {}
    }
    Ok(())
}

enum Passo {
    Nada,
    Subir,
    Baixar,
    Conflito,
}

fn decidir(local: Option<&str>, remoto: Option<&str>, base: Option<&Base>) -> Passo {
    match (local, remoto, base) {
        (None, None, _) => Passo::Nada,
        (Some(_), None, _) => Passo::Subir,
        (None, Some(_), _) => Passo::Baixar,
        (Some(l), Some(r), None) => {
            let _ = (l, r);
            Passo::Conflito // o chamador compara o conteúdo antes de chamar isto de conflito
        }
        (Some(l), Some(r), Some(b)) => match (l != b.local, r != b.remoto) {
            (false, false) => Passo::Nada,
            (true, false) => Passo::Subir,
            (false, true) => Passo::Baixar,
            (true, true) => Passo::Conflito,
        },
    }
}

#[derive(Clone, Copy)]
struct Opcoes<'a> {
    sufixo: &'a str,
    agora_ms: u64,
    abertos: &'a [Uuid],
    remotos: &'a BTreeMap<Uuid, BTreeMap<String, String>>,
}

/// Uma rodada para todos os cadernos. `abertos` são os que a pessoa tem abertos: o que viria do
/// remoto para eles espera (`Relatorio::adiados`), o que vai para o remoto segue. `sufixo` é o texto que a interface põe no título da cópia de
/// um conflito. Erro em um caderno não impede os outros: ele sai em `falhas` junto do id.
pub fn sincronizar(
    store: &Store,
    remoto: &dyn Remoto,
    estado: &mut Estado,
    sufixo: &str,
    agora_ms: u64,
    abertos: &[Uuid],
) -> Result<(Relatorio, Vec<(Uuid, Error)>)> {
    let mut rel = Relatorio::default();
    let mut falhas = Vec::new();
    let locais: Vec<Uuid> = cadernos::listar(store)?.into_iter().map(|c| c.id).collect();
    let remotos = remoto.listar()?;
    let mut tratados = Vec::new();
    for id in estado.ids() {
        if id == ID_PASTAS {
            continue;
        }
        match (locais.contains(&id), remotos.get(&id)) {
            (false, None) => estado.esquecer(id),
            (false, Some(revs))
                if igual_a_base(
                    estado,
                    id,
                    revs.iter().map(|(n, r)| (n.as_str(), r.as_str())),
                    true,
                ) =>
            {
                remoto.excluir(id)?;
                estado.esquecer(id);
                rel.excluidos_no_remoto.push(id);
                tratados.push(id);
            }
            (true, None) => {
                let mut locais_h = Vec::new();
                for n in nomes_locais(store, id)? {
                    let b = ler_local(store, id, &n)?.unwrap_or_default();
                    locais_h.push((n, hash(&b)));
                }
                let intacto = igual_a_base(
                    estado,
                    id,
                    locais_h.iter().map(|(n, h)| (n.as_str(), h.as_str())),
                    false,
                );
                if intacto && abertos.contains(&id) {
                    rel.adiados.push(id);
                } else if intacto {
                    cadernos::excluir(store, id, agora_ms)?;
                    estado.esquecer(id);
                    rel.para_lixeira.push(id);
                    tratados.push(id);
                }
            }
            _ => {}
        }
    }
    estado.gravar(store)?;
    pastas_do_motor(store, remoto, estado, &mut rel)?;
    remoto.fechar(ID_PASTAS)?;
    let mut fila: Vec<Uuid> = locais;
    for id in remotos.keys() {
        if !fila.contains(id) && *id != ID_PASTAS {
            fila.push(*id);
        }
    }
    fila.retain(|i| !tratados.contains(i));
    let mut i = 0;
    while i < fila.len() {
        let id = fila[i];
        i += 1;
        match um_caderno(
            store,
            remoto,
            estado,
            id,
            &Opcoes {
                sufixo,
                agora_ms,
                abertos,
                remotos: &remotos,
            },
            &mut rel,
        )
        .and_then(|novos| remoto.fechar(id).map(|()| novos))
        {
            Ok(novos) => fila.extend(novos),
            Err(e) => {
                // o que já subiu em arquivos soltos precisa chegar ao remoto mesmo assim
                let _ = remoto.fechar(id);
                falhas.push((id, e));
            }
        }
        estado.gravar(store)?;
    }
    estrutura::reconciliar(store, remoto, estado, agora_ms)?;
    estado.gravar(store)?;
    Ok((rel, falhas))
}

fn um_caderno(
    store: &Store,
    remoto: &dyn Remoto,
    estado: &mut Estado,
    id: Uuid,
    op: &Opcoes,
    rel: &mut Relatorio,
) -> Result<Vec<Uuid>> {
    let Opcoes {
        sufixo,
        agora_ms,
        abertos,
        remotos,
    } = *op;
    let revs = remotos.get(&id).cloned().unwrap_or_default();
    // só olha a versão quando o caderno.json de lá mudou desde a última vez: ler custa baixar
    let mudou = revs.get("caderno.json").map(String::as_str)
        != estado.base(id, "caderno.json").map(|b| b.remoto.as_str());
    if let Some(bytes) = revs
        .get("caderno.json")
        .filter(|_| mudou)
        .map(|_| remoto.ler(id, "caderno.json"))
    {
        let c: Caderno = serde_json::from_slice(&bytes?)?;
        if c.version > VERSAO_ATUAL {
            rel.versao_nova.push(id);
            return Ok(vec![]);
        }
    }
    let dir = cadernos::pasta(store, id);
    let existe = dir.join("caderno.json").is_file();
    let mut nomes: Vec<String> = if existe {
        nomes_locais(store, id)?
    } else {
        vec![]
    };
    for n in revs.keys() {
        if sincronizavel(n) && !nomes.contains(n) {
            nomes.push(n.clone());
        }
    }
    // o JSON por último: sem ele a pasta não conta como caderno
    nomes.sort_by_key(|n| n == "caderno.json");

    let mut conflito = false;
    for nome in &nomes {
        let bytes_l = if existe {
            ler_local(store, id, nome)?
        } else {
            None
        };
        let hash_l = bytes_l.as_deref().map(hash);
        let rev_r = revs.get(nome).map(String::as_str);
        let base = estado.base(id, nome).cloned();
        let mut passo = decidir(hash_l.as_deref(), rev_r, base.as_ref());
        if matches!(passo, Passo::Conflito)
            && let Some(b) = bytes_l.as_deref()
        {
            // mesmo conteúdo dos dois lados: só falta guardar a base
            let r = remoto.ler(id, nome)?;
            if hash(&r) == hash(b) {
                estado.definir(id, nome, Base::nova(hash(b), rev_r.unwrap_or_default()));
                passo = Passo::Nada;
            }
        }
        match passo {
            Passo::Nada => {}
            Passo::Subir => {
                let b = bytes_l.ok_or_else(|| Error::NotFound(nome.clone()))?;
                let rev = remoto.gravar(id, nome, &b)?;
                estado.definir(id, nome, Base::nova(hash(&b), &rev));
                rel.subiu += 1;
            }
            Passo::Baixar if existe && abertos.contains(&id) => {
                // quem está escrevendo nele tem ids de traço que podem colidir com os de lá
                if !rel.adiados.contains(&id) {
                    rel.adiados.push(id);
                }
            }
            Passo::Baixar => {
                let b = remoto.ler(id, nome)?;
                conferir(nome, &b)?;
                // a pessoa pode ter escrito enquanto o arquivo descia: então não se grava por cima
                if existe && ler_local(store, id, nome)?.as_deref().map(hash) != hash_l {
                    conflito = true;
                    continue;
                }
                let p = dir.join(nome);
                std::fs::create_dir_all(&dir).at(&dir)?;
                write_atomic(&p, &b)?;
                estado.definir(id, nome, Base::nova(hash(&b), rev_r.unwrap_or_default()));
                rel.baixou += 1;
            }
            Passo::Conflito => conflito = true,
        }
    }
    if !conflito {
        return Ok(vec![]);
    }
    // 1. a versão do remoto vira outro caderno; 2. a local passa a ser a do remoto.
    let copia = copiar_do_remoto(store, remoto, id, &revs, sufixo, agora_ms)?;
    for nome in &nomes {
        let Some(b) = ler_local(store, id, nome)? else {
            continue;
        };
        let rev = remoto.gravar(id, nome, &b)?;
        estado.definir(id, nome, Base::nova(hash(&b), &rev));
        rel.subiu += 1;
    }
    rel.conflitos.push((id, copia));
    Ok(vec![copia])
}

fn copiar_do_remoto(
    store: &Store,
    remoto: &dyn Remoto,
    id: Uuid,
    revs: &BTreeMap<String, String>,
    sufixo: &str,
    agora_ms: u64,
) -> Result<Uuid> {
    let novo = Uuid::new_v4();
    let dir = cadernos::pasta(store, novo);
    std::fs::create_dir_all(&dir).at(&dir)?;
    let feito = || -> Result<()> {
        for nome in revs
            .keys()
            .filter(|n| sincronizavel(n) && *n != "caderno.json")
        {
            let b = remoto.ler(id, nome)?;
            conferir(nome, &b)?;
            write_atomic(&dir.join(nome), &b)?;
        }
        let mut c: Caderno = serde_json::from_slice(&remoto.ler(id, "caderno.json")?)?;
        c.id = novo;
        c.titulo = format!("{} {sufixo}", c.titulo)
            .trim()
            .chars()
            .take(cadernos::TITULO_MAX)
            .collect();
        c.alterado_em = agora_ms;
        write_atomic(&dir.join("caderno.json"), &serde_json::to_vec_pretty(&c)?)
    };
    if let Err(e) = feito() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(novo)
}

/// Os arquivos de agora são exatamente os da última sincronização, sem nenhum a mais, a menos ou
/// mudado: só então uma exclusão do outro lado pode ser seguida sem perder trabalho.
fn igual_a_base<'a>(
    estado: &Estado,
    id: Uuid,
    atuais: impl Iterator<Item = (&'a str, &'a str)>,
    remoto: bool,
) -> bool {
    let Some(base) = estado.arquivos(id) else {
        return false;
    };
    let atuais: BTreeMap<&str, &str> = atuais.filter(|(n, _)| sincronizavel(n)).collect();
    atuais.len() == base.len()
        && base.iter().all(|(n, b)| {
            atuais
                .get(n.as_str())
                .is_some_and(|v| *v == if remoto { &b.remoto } else { &b.local })
        })
}

/// `pastas.json`: igual aos cadernos, mas um conflito não vira cópia: as duas listas se juntam.
fn pastas_do_motor(
    store: &Store,
    remoto: &dyn Remoto,
    estado: &mut Estado,
    rel: &mut Relatorio,
) -> Result<()> {
    let local = pastas::ler(store)?;
    let bytes_l = if local == pastas::Pastas::default() {
        None
    } else {
        Some(serde_json::to_vec_pretty(&local)?)
    };
    let rev_r = remoto
        .listar()?
        .remove(&ID_PASTAS)
        .and_then(|mut f| f.remove(ARQ_PASTAS));
    let hash_l = bytes_l.as_deref().map(hash);
    let base = estado.base(ID_PASTAS, ARQ_PASTAS).cloned();
    let baixar = |rev: &str| -> Result<pastas::Pastas> {
        let _ = rev;
        Ok(serde_json::from_slice(&remoto.ler(ID_PASTAS, ARQ_PASTAS)?)?)
    };
    let subir = |p: &pastas::Pastas, estado: &mut Estado, rel: &mut Relatorio| -> Result<()> {
        let b = serde_json::to_vec_pretty(p)?;
        let rev = remoto.gravar(ID_PASTAS, ARQ_PASTAS, &b)?;
        estado.definir(ID_PASTAS, ARQ_PASTAS, Base::nova(hash(&b), &rev));
        rel.subiu += 1;
        Ok(())
    };
    match decidir(hash_l.as_deref(), rev_r.as_deref(), base.as_ref()) {
        Passo::Nada => {}
        Passo::Subir => subir(&local, estado, rel)?,
        Passo::Baixar => {
            let r = baixar(rev_r.as_deref().unwrap_or_default())?;
            pastas::gravar(store, &r)?;
            estado.definir(
                ID_PASTAS,
                ARQ_PASTAS,
                Base::nova(
                    hash(&serde_json::to_vec_pretty(&r)?),
                    rev_r.as_deref().unwrap_or_default(),
                ),
            );
            rel.baixou += 1;
        }
        Passo::Conflito => {
            let junto = local.unir(&baixar(rev_r.as_deref().unwrap_or_default())?);
            pastas::gravar(store, &junto)?;
            subir(&junto, estado, rel)?;
        }
    }
    Ok(())
}
