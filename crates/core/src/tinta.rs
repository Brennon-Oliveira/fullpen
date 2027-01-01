//! Diário de tinta: o arquivo `tinta` de um caderno, só com acréscimos.
//!
//! Escrever à mão gera uma gravação a cada fração de segundo. Regravar o caderno inteiro a cada
//! traço custaria cada vez mais; aqui cada lote vira registros no fim do arquivo:
//!
//! ```text
//! cabeçalho: "FPTINTA1"
//! registro:  tipo u8 | tamanho u32 | corpo | crc32 (de tipo + tamanho + corpo)
//! ```
//!
//! Tipo 1 grava traços (novos ou alterados, pela id); tipo 2 remove ids. Uma queda no meio da
//! gravação só perde a cauda: a leitura para no primeiro registro inválido e a compactação
//! reescreve o arquivo limpo com `write_atomic`. Inteiros e floats em little-endian.
//!
//! O traço: id u32 (é também a ordem de desenho) | ferramenta u8 | 3 bytes reservados | cor u32 |
//! largura f32 | origem x f64 | origem y f64 | n u32 | reservado u32 | n pontos de 5 f32
//! (x, y, raio, opacidade, tempo em ms), relativos à origem.

use crate::atomic::write_atomic;
use crate::error::{Error, IoContext, Result};
use std::collections::BTreeMap;
use std::io::{Seek, SeekFrom, Write};
use std::path::Path;

pub const MAGICO: &[u8; 8] = b"FPTINTA1";
pub const GRAVAR: u8 = 1;
pub const REMOVER: u8 = 2;

pub const TRACO_CABECALHO: usize = 40;
pub const PONTO: usize = 20;
const N_PONTOS: usize = 32;

/// Compacta quando o arquivo passa disto e mais da metade dele é registro morto.
const FOLGA: usize = 64 * 1024;

fn u32_em(b: &[u8], i: usize) -> Option<u32> {
    let s = b.get(i..i.checked_add(4)?)?;
    Some(u32::from_le_bytes(s.try_into().ok()?))
}

fn invalido(msg: &str) -> Error {
    Error::Invalid(msg.into())
}

/// Separa um bloco de traços colados em `(id, bytes)`. Falha se sobrar ou faltar byte.
pub fn dividir_tracos(mut b: &[u8]) -> Result<Vec<(u32, &[u8])>> {
    let mut out = Vec::new();
    while !b.is_empty() {
        let (Some(id), Some(n)) = (u32_em(b, 0), u32_em(b, N_PONTOS)) else {
            return Err(invalido("traço cortado"));
        };
        let total = (n as usize)
            .checked_mul(PONTO)
            .and_then(|t| t.checked_add(TRACO_CABECALHO))
            .filter(|t| n > 0 && *t <= b.len())
            .ok_or_else(|| invalido("traço com tamanho inválido"))?;
        let (traco, resto) = b.split_at(total);
        out.push((id, traco));
        b = resto;
    }
    Ok(out)
}

fn ids_de(corpo: &[u8]) -> Result<impl Iterator<Item = u32> + '_> {
    if !corpo.len().is_multiple_of(4) {
        return Err(invalido("lista de ids cortada"));
    }
    Ok(corpo
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| u32::from_le_bytes(*c)))
}

/// Um lote vindo da interface: sequência de `tipo u8 | tamanho u32 | corpo`, sem crc. Confere tudo
/// antes de devolver, para nada inválido chegar ao disco.
fn ler_lote(mut b: &[u8]) -> Result<Vec<(u8, &[u8])>> {
    let mut out = Vec::new();
    while !b.is_empty() {
        let tam = u32_em(b, 1).ok_or_else(|| invalido("lote cortado"))? as usize;
        let fim = tam.checked_add(5).ok_or_else(|| invalido("lote cortado"))?;
        let corpo = b.get(5..fim).ok_or_else(|| invalido("lote cortado"))?;
        match b[0] {
            GRAVAR => drop(dividir_tracos(corpo)?),
            REMOVER => drop(ids_de(corpo)?),
            _ => return Err(invalido("tipo de registro desconhecido")),
        }
        out.push((b[0], corpo));
        b = &b[fim..];
    }
    Ok(out)
}

fn registro(out: &mut Vec<u8>, tipo: u8, corpo: &[u8]) -> Result<()> {
    let tam = u32::try_from(corpo.len()).map_err(|_| invalido("registro grande demais"))?;
    let ini = out.len();
    out.push(tipo);
    out.extend_from_slice(&tam.to_le_bytes());
    out.extend_from_slice(corpo);
    let crc = crc32fast::hash(&out[ini..]);
    out.extend_from_slice(&crc.to_le_bytes());
    Ok(())
}

/// Acrescenta um traço codificado a `out`. Cada ponto: x, y, raio, opacidade e tempo.
pub fn codificar_traco(
    out: &mut Vec<u8>,
    id: u32,
    ferramenta: u8,
    cor: u32,
    largura: f32,
    origem: (f64, f64),
    pontos: &[[f32; 5]],
) {
    out.extend_from_slice(&id.to_le_bytes());
    out.extend_from_slice(&[ferramenta, 0, 0, 0]);
    out.extend_from_slice(&cor.to_le_bytes());
    out.extend_from_slice(&largura.to_le_bytes());
    out.extend_from_slice(&origem.0.to_le_bytes());
    out.extend_from_slice(&origem.1.to_le_bytes());
    out.extend_from_slice(
        &u32::try_from(pontos.len())
            .unwrap_or(u32::MAX)
            .to_le_bytes(),
    );
    out.extend_from_slice(&[0; 4]);
    for v in pontos.iter().flatten() {
        out.extend_from_slice(&v.to_le_bytes());
    }
}

/// Acrescenta a `lote` um registro que grava estes traços já codificados.
pub fn lote_gravar(lote: &mut Vec<u8>, tracos: &[u8]) -> Result<()> {
    let tam = u32::try_from(tracos.len()).map_err(|_| invalido("registro grande demais"))?;
    lote.push(GRAVAR);
    lote.extend_from_slice(&tam.to_le_bytes());
    lote.extend_from_slice(tracos);
    Ok(())
}

struct Leitura<'a> {
    vivos: BTreeMap<u32, &'a [u8]>,
    /// Falso se o arquivo terminou num registro inválido.
    inteiro: bool,
}

fn reproduzir(bytes: &[u8]) -> Leitura<'_> {
    let mut vivos = BTreeMap::new();
    let Some(mut b) = bytes.strip_prefix(MAGICO.as_slice()) else {
        return Leitura {
            vivos,
            inteiro: false,
        };
    };
    while !b.is_empty() {
        let Some(tam) = u32_em(b, 1).map(|t| t as usize) else {
            break;
        };
        let Some(crc) = tam.checked_add(5).and_then(|fim| u32_em(b, fim)) else {
            break;
        };
        let fim = tam + 5;
        if crc32fast::hash(&b[..fim]) != crc {
            break;
        }
        let corpo = &b[5..fim];
        match b[0] {
            GRAVAR => match dividir_tracos(corpo) {
                Ok(tracos) => vivos.extend(tracos),
                Err(_) => break,
            },
            REMOVER => match ids_de(corpo) {
                Ok(ids) => ids.for_each(|id| {
                    vivos.remove(&id);
                }),
                Err(_) => break,
            },
            _ => break,
        }
        b = &b[fim + 4..];
    }
    Leitura {
        vivos,
        inteiro: b.is_empty(),
    }
}

/// Confere que os bytes são um diário de tinta (de um pacote que vem de fora). Cauda cortada passa:
/// `ler` a conserta ao abrir; só o que não começa pelo cabeçalho é recusado.
pub fn validar(bytes: &[u8]) -> Result<()> {
    if bytes.starts_with(MAGICO.as_slice()) {
        Ok(())
    } else {
        Err(invalido("tinta ilegível"))
    }
}

/// Os traços vivos, colados na ordem da id. Conserta a cauda cortada e compacta quando vale a pena
/// (a data de modificação é mantida: compactar não é editar). Um arquivo com defeito fica guardado
/// ao lado como `.corrupt` antes de ser reescrito.
pub fn ler(path: &Path) -> Result<Vec<u8>> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => {
            return Err(Error::Io {
                path: path.into(),
                source: e,
            });
        }
    };
    let lido = reproduzir(&bytes);
    let mut vivos = Vec::with_capacity(lido.vivos.values().map(|t| t.len()).sum());
    for t in lido.vivos.values() {
        vivos.extend_from_slice(t);
    }
    let muito_morto = bytes.len() > FOLGA && vivos.len() < bytes.len() / 2;
    if !lido.inteiro || muito_morto {
        if !lido.inteiro {
            let copia = path.with_extension("corrupt");
            std::fs::write(&copia, &bytes).at(&copia)?;
        }
        let quando = std::fs::metadata(path).and_then(|m| m.modified()).ok();
        let mut novo = MAGICO.to_vec();
        if !vivos.is_empty() {
            registro(&mut novo, GRAVAR, &vivos)?;
        }
        write_atomic(path, &novo)?;
        if let Some(q) = quando
            && let Ok(f) = std::fs::OpenOptions::new().write(true).open(path)
        {
            let _ = f.set_modified(q);
        }
    }
    Ok(vivos)
}

/// Acrescenta um lote no fim do diário. Se a gravação falhar no meio, o arquivo volta ao tamanho
/// de antes, e a interface pode mandar o mesmo lote de novo.
pub fn acrescentar(path: &Path, lote: &[u8]) -> Result<()> {
    let registros = ler_lote(lote)?;
    if registros.is_empty() {
        return Ok(());
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(path)
        .at(path)?;
    let antes = f.seek(SeekFrom::End(0)).at(path)?;
    let mut out = Vec::with_capacity(lote.len() + 64);
    if antes == 0 {
        out.extend_from_slice(MAGICO);
    }
    for (tipo, corpo) in registros {
        registro(&mut out, tipo, corpo)?;
    }
    if let Err(e) = f.write_all(&out).and_then(|()| f.sync_data()) {
        let _ = f.set_len(antes);
        return Err(Error::Io {
            path: path.into(),
            source: e,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn traco(id: u32, n: u32) -> Vec<u8> {
        let mut t = vec![0u8; TRACO_CABECALHO + n as usize * PONTO];
        t[..4].copy_from_slice(&id.to_le_bytes());
        t[N_PONTOS..N_PONTOS + 4].copy_from_slice(&n.to_le_bytes());
        t
    }

    fn lote(tipo: u8, corpo: &[u8]) -> Vec<u8> {
        let mut b = vec![tipo];
        b.extend_from_slice(&(corpo.len() as u32).to_le_bytes());
        b.extend_from_slice(corpo);
        b
    }

    fn ids(b: &[u8]) -> Vec<u32> {
        dividir_tracos(b).unwrap().iter().map(|t| t.0).collect()
    }

    #[test]
    fn grava_remove_e_devolve_na_ordem_da_id() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("tinta");
        assert!(ler(&p).unwrap().is_empty());
        acrescentar(&p, &lote(GRAVAR, &[traco(3, 2), traco(1, 1)].concat())).unwrap();
        let mut dois = lote(REMOVER, &3u32.to_le_bytes());
        dois.extend(lote(GRAVAR, &traco(2, 4)));
        acrescentar(&p, &dois).unwrap();
        assert_eq!(ids(&ler(&p).unwrap()), [1, 2]);
    }

    #[test]
    fn regravar_a_mesma_id_substitui() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("tinta");
        acrescentar(&p, &lote(GRAVAR, &traco(1, 1))).unwrap();
        acrescentar(&p, &lote(GRAVAR, &traco(1, 7))).unwrap();
        assert_eq!(ler(&p).unwrap(), traco(1, 7));
    }

    #[test]
    fn queda_em_qualquer_ponto_do_ultimo_lote_preserva_o_anterior() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("tinta");
        acrescentar(&p, &lote(GRAVAR, &traco(1, 1))).unwrap();
        let bom = std::fs::read(&p).unwrap().len();
        acrescentar(&p, &lote(GRAVAR, &traco(2, 1))).unwrap();
        let tudo = std::fs::read(&p).unwrap();
        for corte in bom + 1..tudo.len() {
            std::fs::write(&p, &tudo[..corte]).unwrap();
            assert_eq!(ids(&ler(&p).unwrap()), [1], "corte em {corte}");
            // depois do conserto, um lote novo é lido normalmente
            acrescentar(&p, &lote(GRAVAR, &traco(5, 1))).unwrap();
            assert_eq!(ids(&ler(&p).unwrap()), [1, 5], "corte em {corte}");
        }
        assert!(p.with_extension("corrupt").exists());
    }

    #[test]
    fn lote_invalido_nao_toca_no_arquivo() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("tinta");
        for ruim in [
            vec![9, 0, 0, 0, 0],
            vec![GRAVAR, 255, 255, 255, 255],
            lote(GRAVAR, &traco(1, 2)[..50]),
            lote(REMOVER, &[1, 2, 3]),
        ] {
            assert!(acrescentar(&p, &ruim).is_err());
        }
        assert!(!p.exists());
    }

    #[test]
    fn compacta_sem_mudar_a_data() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("tinta");
        for _ in 0..10 {
            acrescentar(&p, &lote(GRAVAR, &traco(1, 1000))).unwrap();
        }
        let antes = std::fs::metadata(&p).unwrap();
        assert_eq!(ler(&p).unwrap(), traco(1, 1000));
        let depois = std::fs::metadata(&p).unwrap();
        assert!(depois.len() < antes.len() / 5);
        assert_eq!(antes.modified().unwrap(), depois.modified().unwrap());
        assert_eq!(ler(&p).unwrap(), traco(1, 1000));
    }
}
