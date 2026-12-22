//! Da nota do Samsung Notes para um caderno: escala, lugar de cada folha, canetas e espessura.
//!
//! A nota vira caderno de folhas, com as páginas de PDF e as em branco na ordem em que estavam. A
//! nota de rolagem contínua e sem PDF é uma folha comprida só, e vira caderno de rolagem. O papel
//! (pauta e cor) vem junto.

use crate::cadernos::{
    self, Caderno, Conteudo, Cor, Fonte, LARGURA_FOLHA, Pagina, Papel, TITULO_MAX, Tipo,
};
use crate::error::Result;
use crate::sdocx::{self, Caneta, Folha, Fora, Modelo, Traco, luz};
use crate::store::Store;
use crate::tinta;

/// Altura sobre largura a partir da qual a folha é uma rolagem contínua. A A4 em pé tem 1,41.
const ROLAGEM_MIN: f64 = 2.0;
/// Ponto cujo desvio é menor que isto não muda o desenho nem de perto.
const TOLERANCIA: f32 = 0.03;
/// Tinta por registro do diário: um defeito no disco não leva a nota inteira.
const REGISTRO_MAX: usize = 4 << 20;

pub struct Importado {
    pub caderno: Caderno,
    pub fora: Fora,
}

/// Nome do arquivo sem extensão, sem a data que o Samsung Notes acrescenta (`_AAMMDD_HHMMSS`).
pub fn titulo_de(arquivo: &str) -> String {
    let seis = |s: &str| s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit());
    let mut p = arquivo.rsplitn(3, '_');
    let nome = match (p.next(), p.next(), p.next()) {
        (Some(hora), Some(data), Some(nome)) if seis(hora) && seis(data) && !nome.is_empty() => {
            nome
        }
        _ => arquivo,
    };
    nome.chars().take(TITULO_MAX).collect()
}

/// Cria o caderno a partir dos bytes de um `.sdocx`.
///
/// `medir` devolve o tamanho das páginas de um PDF, ou `None` se ele não abre (com senha ou com
/// defeito): as folhas dele ficam em branco, com a tinta no lugar.
pub fn importar_nota(
    store: &Store,
    titulo: &str,
    bytes: &[u8],
    medir: impl Fn(&[u8]) -> Option<Vec<Pagina>>,
    agora_ms: u64,
) -> Result<Importado> {
    let mut nota = sdocx::ler(bytes)?;
    let medidas: Vec<_> = nota.pdfs.iter().map(|p| medir(p)).collect();
    nota.fora.pdfs += u32::try_from(medidas.iter().filter(|m| m.is_none()).count()).unwrap_or(0);
    let folhas = usadas(&nota.folhas);
    let rolagem = match folhas {
        [f] if f.partes.is_empty() && f.altura >= f.largura * ROLAGEM_MIN => Some(f),
        _ => None,
    };
    let (tipo, mut paginas, tracos) = match rolagem {
        Some(f) => (Tipo::Rolagem, Vec::new(), em_rolagem(f)),
        None => {
            let (paginas, tracos) = em_paginas(folhas, &medidas);
            (Tipo::Folhas, paginas, tracos)
        }
    };
    // o papel mais comum é o do caderno; só as folhas diferentes guardam o próprio
    let pautadas = folhas.iter().filter(|f| papel_de(f) == Papel::Pautado);
    let papel = if pautadas.count() * 2 > folhas.len() {
        Papel::Pautado
    } else {
        Papel::Liso
    };
    for p in &mut paginas {
        p.papel = p.papel.filter(|q| *q != papel);
    }
    // com PDF o papel é branco. Papel claro também vira branco: o cinza e o creme quase brancos do
    // Samsung Notes (252 e 230) são o "branco" dele
    let cor = if nota.pdfs.is_empty() && folhas.iter().all(|f| f.escura) {
        Cor::Escura
    } else {
        Cor::Branca
    };
    let conteudo = Conteudo {
        origem: cadernos::origem_de(bytes),
        tipo,
        papel,
        cor,
        paginas,
        pdfs: &nota.pdfs,
        tinta: &codificar(&tracos)?,
    };
    Ok(Importado {
        caderno: cadernos::criar_com(store, titulo, conteudo, agora_ms)?,
        fora: nota.fora,
    })
}

/// Da unidade da folha para o mundo: `mundo = destino + (folha - origem) * escala`.
#[derive(Debug, Clone, Copy)]
struct Lugar {
    origem: (f64, f64),
    destino: (f64, f64),
    escala: f64,
}

/// Onde uma página fica na folha (x0, y0, x1, y1) e a escala dela.
type Area = ([f64; 4], f64);

struct Posto<'a> {
    traco: &'a Traco,
    lugar: Lugar,
    escura: bool,
}

fn papel_de(f: &Folha) -> Papel {
    match f.modelo {
        Modelo::Pautado => Papel::Pautado,
        Modelo::Liso | Modelo::Outro => Papel::Liso,
    }
}

/// Sem as folhas vazias do fim: o Samsung Notes mantém uma à espera de escrita.
fn usadas(folhas: &[Folha]) -> &[Folha] {
    let ultima = folhas
        .iter()
        .rposition(|f| !f.tracos.is_empty() || !f.partes.is_empty())
        .map_or(1, |i| i + 1);
    &folhas[..ultima.min(folhas.len())]
}

fn em_rolagem(f: &Folha) -> Vec<Posto<'_>> {
    let largura = f64::from(LARGURA_FOLHA);
    let lugar = Lugar {
        origem: (0.0, 0.0),
        destino: (-largura / 2.0, 0.0),
        escala: largura / f.largura,
    };
    f.tracos
        .iter()
        .map(|traco| Posto {
            traco,
            lugar,
            escura: f.escura,
        })
        .collect()
}

fn em_paginas<'a>(
    folhas: &'a [Folha],
    medidas: &[Option<Vec<Pagina>>],
) -> (Vec<Pagina>, Vec<Posto<'a>>) {
    let medida = |f: Fonte| {
        medidas
            .get(f.arquivo as usize)?
            .as_ref()?
            .get(f.pagina as usize)
            .filter(|p| p.largura > 0.0 && p.altura > 0.0)
    };
    // as folhas em branco acompanham a largura do PDF, para a coluna ficar certa
    let largura = folhas
        .iter()
        .flat_map(|f| &f.partes)
        .find_map(|p| {
            medida(Fonte {
                arquivo: p.pdf,
                pagina: p.pagina,
            })
        })
        .map_or(f64::from(LARGURA_FOLHA), |p| f64::from(p.largura));

    let mut paginas = Vec::new();
    // de cada folha: a primeira página dela e, por página, a área que ocupa na folha e a escala
    let mut areas: Vec<(usize, Vec<Area>)> = Vec::new();
    for f in folhas {
        let mut destas = Vec::new();
        let primeira = paginas.len();
        let mut por = |area: [f64; 4], fonte: Option<Fonte>| {
            let (w, h) = (area[2] - area[0], area[3] - area[1]);
            let pagina = match fonte.and_then(|f| medida(f).map(|m| (f, m))) {
                Some((fonte, m)) => Pagina {
                    fonte: Some(fonte),
                    ..Pagina::nova(m.largura, m.altura)
                },
                None => Pagina {
                    papel: Some(papel_de(f)),
                    ..Pagina::em_branco(largura as f32, (h * largura / w) as f32)
                },
            };
            destas.push((area, f64::from(pagina.largura) / w));
            paginas.push(pagina);
        };
        if f.partes.is_empty() {
            por([0.0, 0.0, f.largura, f.altura], None);
        }
        for p in &f.partes {
            let fonte = Fonte {
                arquivo: p.pdf,
                pagina: p.pagina,
            };
            por(p.area, Some(fonte));
        }
        areas.push((primeira, destas));
    }

    let cantos = cadernos::dispor(&paginas);
    let mut out = Vec::new();
    for (f, (primeira, areas)) in folhas.iter().zip(&areas) {
        for traco in &f.tracos {
            let Some(i) = mais_perto(traco, areas) else {
                continue;
            };
            let (area, escala) = areas[i];
            out.push(Posto {
                traco,
                lugar: Lugar {
                    origem: (area[0], area[1]),
                    destino: cantos[primeira + i],
                    escala,
                },
                escura: f.escura,
            });
        }
    }
    (paginas, out)
}

/// A página em que o meio do traço cai, ou a mais próxima.
fn mais_perto(t: &Traco, areas: &[Area]) -> Option<usize> {
    if areas.len() < 2 {
        return (!areas.is_empty()).then_some(0);
    }
    let meio = |k: usize| {
        let (a, b) = t
            .pontos
            .iter()
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), p| {
                (a.min(p[k]), b.max(p[k]))
            });
        f64::midpoint(a, b)
    };
    let (x, y) = (meio(0), meio(1));
    let longe = |a: &[f64; 4]| {
        let dx = (a[0] - x).max(x - a[2]).max(0.0);
        let dy = (a[1] - y).max(y - a[3]).max(0.0);
        dx.hypot(dy)
    };
    (0..areas.len()).min_by(|a, b| longe(&areas[*a].0).total_cmp(&longe(&areas[*b].0)))
}

/// Fração da espessura nominal que o Samsung Notes pinta conforme a pressão. Medida em 81 mil pontos
/// de 65 folhas, comparando os traços com as miniaturas que ele mesmo gera.
fn fracao(pressao: f32) -> f32 {
    let u = ((pressao - 0.1) / 0.75).clamp(0.0, 1.0);
    0.59 + 0.37 * u * u * (3.0 - 2.0 * u)
}

fn raio_e_opacidade(t: &Traco, largura: f32, pressao: f32) -> (f32, f32) {
    let meia = largura / 2.0;
    match t.caneta {
        Caneta::Tinteiro => (meia * fracao(pressao), t.opacidade),
        Caneta::Esfera => (meia * 0.85, t.opacidade),
        Caneta::Lapis => (meia * (0.7 + 0.3 * pressao), 0.35 + 0.6 * pressao),
        // a transparência do marca-texto é a do próprio Fullpen
        Caneta::Marca => (meia, 1.0),
    }
}

/// Tinta clara de um papel escuro: troca a claridade e mantém o tom, senão some no papel claro.
/// (No tema escuro a interface clareia de volta.)
fn cor_de(t: &Traco, escura: bool) -> u32 {
    let [r, g, b] = t.cor;
    let c = if escura && t.caneta != Caneta::Marca && luz(r, g, b) > 0.5 {
        let soma = i16::from(r.max(g).max(b)) + i16::from(r.min(g).min(b));
        t.cor
            .map(|v| u8::try_from((i16::from(v) + 255 - soma).clamp(0, 255)).unwrap_or(0))
    } else {
        t.cor
    };
    u32::from_be_bytes([0, c[0], c[1], c[2]])
}

/// O lote do diário com todos os traços, na ordem em que foram escritos.
fn codificar(postos: &[Posto]) -> Result<Vec<u8>> {
    let mut lote = Vec::new();
    let mut bloco = Vec::new();
    for (id, p) in (1u32..).zip(postos) {
        let t = p.traco;
        let Some(ini) = t.pontos.first() else {
            continue;
        };
        let escala = p.lugar.escala;
        let largura = (f64::from(t.largura) * escala) as f32;
        let pontos: Vec<[f32; 5]> = t
            .pontos
            .iter()
            .map(|q| {
                let (raio, alfa) = raio_e_opacidade(t, largura, q[2] as f32);
                [
                    ((q[0] - ini[0]) * escala) as f32,
                    ((q[1] - ini[1]) * escala) as f32,
                    raio,
                    alfa,
                    (q[3] - ini[3]) as f32,
                ]
            })
            .collect();
        let origem = (
            p.lugar.destino.0 + (ini[0] - p.lugar.origem.0) * escala,
            p.lugar.destino.1 + (ini[1] - p.lugar.origem.1) * escala,
        );
        // a mesma ordem de `CANETAS` em ui/src/cadernos/traco.ts
        let ferramenta = match t.caneta {
            Caneta::Tinteiro => 0,
            Caneta::Esfera => 1,
            Caneta::Lapis => 2,
            Caneta::Marca => 3,
        };
        tinta::codificar_traco(
            &mut bloco,
            id,
            ferramenta,
            cor_de(t, p.escura),
            largura,
            origem,
            &simplificar(&pontos),
        );
        if bloco.len() >= REGISTRO_MAX {
            tinta::lote_gravar(&mut lote, &bloco)?;
            bloco.clear();
        }
    }
    if !bloco.is_empty() {
        tinta::lote_gravar(&mut lote, &bloco)?;
    }
    Ok(lote)
}

/// Douglas-Peucker em posição, raio e opacidade: o mesmo critério de `simplificar` em `pena.ts`.
fn simplificar(p: &[[f32; 5]]) -> Vec<[f32; 5]> {
    if p.len() < 3 {
        return p.to_vec();
    }
    let mut fica = vec![false; p.len()];
    fica[0] = true;
    fica[p.len() - 1] = true;
    let mut pilha = vec![(0, p.len() - 1)];
    while let Some((i, j)) = pilha.pop() {
        let (a, b) = (p[i], p[j]);
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let l2 = dx * dx + dy * dy;
        let mut pior = (TOLERANCIA, None);
        for (k, c) in p.iter().enumerate().take(j).skip(i + 1) {
            let u = if l2 == 0.0 {
                0.0
            } else {
                (((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / l2).clamp(0.0, 1.0)
            };
            let e = (c[0] - a[0] - u * dx).hypot(c[1] - a[1] - u * dy)
                + (c[2] - a[2] - u * (b[2] - a[2])).abs()
                + ((c[3] - a[3] - u * (b[3] - a[3])).abs() - 0.02).max(0.0) * TOLERANCIA * 50.0;
            if e > pior.0 {
                pior = (e, Some(k));
            }
        }
        if let Some(k) = pior.1 {
            fica[k] = true;
            pilha.push((i, k));
            pilha.push((k, j));
        }
    }
    p.iter()
        .zip(fica)
        .filter_map(|(q, f)| f.then_some(*q))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sdocx::teste::{Pagina as P, Risco, nota, zipar};

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        (d, s)
    }

    struct Lido {
        ferramenta: u8,
        cor: u32,
        largura: f32,
        origem: (f64, f64),
        n: usize,
    }

    fn tinta_de(s: &Store, c: &Caderno) -> Vec<Lido> {
        let b = cadernos::ler_tinta(s, c.id).unwrap();
        tinta::dividir_tracos(&b)
            .unwrap()
            .iter()
            .map(|(_, t)| Lido {
                ferramenta: t[4],
                cor: u32::from_le_bytes(t[8..12].try_into().unwrap()),
                largura: f32::from_le_bytes(t[12..16].try_into().unwrap()),
                origem: (
                    f64::from_le_bytes(t[16..24].try_into().unwrap()),
                    f64::from_le_bytes(t[24..32].try_into().unwrap()),
                ),
                n: (t.len() - tinta::TRACO_CABECALHO) / tinta::PONTO,
            })
            .collect()
    }

    fn a4(n: usize) -> impl Fn(&[u8]) -> Option<Vec<Pagina>> {
        move |b| (b == b"%PDF").then(|| vec![Pagina::nova(800.0, 1000.0); n])
    }

    #[test]
    fn nota_de_tinta_vira_caderno_de_folhas() {
        let (_d, s) = store();
        let folha = |risco| P {
            tamanho: (1588, 2000),
            riscos: vec![risco],
            ..P::default()
        };
        let b = nota(
            &[
                folha(Risco::em(100.0, 200.0)),
                folha(Risco {
                    cor: Some([255, 0, 0, 255]),
                    ..Risco::em(100.0, 200.0)
                }),
            ],
            &[],
        );
        let r = importar_nota(&s, "Aula", &b, |_| None, 7).unwrap();
        assert_eq!(r.fora, Fora::default());
        assert_eq!((r.caderno.tipo, r.caderno.cor), (Tipo::Folhas, Cor::Branca));
        assert_eq!(r.caderno.paginas, vec![Pagina::em_branco(794.0, 1000.0); 2]);
        let t = tinta_de(&s, &r.caderno);
        // 1588 de largura para 794: metade
        assert_eq!(t[0].origem, (-397.0 + 50.0, 100.0));
        assert_eq!(t[1].origem, (-397.0 + 50.0, 1128.0));
        assert_eq!((t[0].cor, t[1].cor), (0, 0xFF_0000));
        assert_eq!((t[0].ferramenta, t[0].largura), (0, 3.0));
        // reta de pressão constante: bastam as pontas
        assert_eq!(t[0].n, 2);
        assert_eq!(cadernos::ler(&s, r.caderno.id).unwrap(), {
            let mut c = r.caderno.clone();
            c.alterado_em = cadernos::ler(&s, c.id).unwrap().alterado_em;
            c
        });
    }

    #[test]
    fn rolagem_continua_separa_as_paginas_e_leva_a_tinta_junto() {
        let (_d, s) = store();
        let paginas = [
            P {
                tamanho: (400, 1020),
                partes: vec![(0, 0, [0, 0, 400, 500]), (0, 1, [0, 520, 400, 1020])],
                riscos: vec![Risco::em(40.0, 50.0), Risco::em(40.0, 570.0)],
                ..P::default()
            },
            // folha em branco inserida, com tinta
            P {
                tamanho: (400, 600),
                riscos: vec![Risco::em(0.0, 0.0)],
                ..P::default()
            },
            // a folha vazia do fim não vem
            P::default(),
        ];
        let r = importar_nota(&s, "", &nota(&paginas, &[(0, b"%PDF")]), a4(2), 7).unwrap();
        let p = &r.caderno.paginas;
        assert_eq!(p.len(), 3);
        let fonte = |pagina| Some(Fonte { arquivo: 0, pagina });
        assert_eq!(
            (p[0].fonte, p[1].fonte, p[2].fonte),
            (fonte(0), fonte(1), None)
        );
        assert!(p[2].branca && !p[1].branca);
        assert_eq!((p[2].largura, p[2].altura), (800.0, 1200.0));
        let o: Vec<_> = tinta_de(&s, &r.caderno).iter().map(|t| t.origem).collect();
        assert_eq!(o, [(-320.0, 100.0), (-320.0, 1128.0), (-400.0, 2056.0)]);
        assert!(cadernos::caminho_pdf(&s, r.caderno.id, 0).exists());
    }

    #[test]
    fn a_pauta_vem_junto_e_so_a_folha_diferente_guarda_o_papel() {
        let (_d, s) = store();
        let folha = |fabrica| P {
            fabrica,
            riscos: vec![Risco::em(0.0, 0.0)],
            ..P::default()
        };
        let b = nota(&[folha(Some(1)), folha(None), folha(Some(1))], &[]);
        let c = importar_nota(&s, "", &b, |_| None, 7).unwrap().caderno;
        assert_eq!(c.papel, Papel::Pautado);
        let p: Vec<_> = c.paginas.iter().map(|p| p.papel).collect();
        assert_eq!(p, [None, Some(Papel::Liso), None]);
    }

    #[test]
    fn rolagem_continua_sem_pdf_vira_caderno_de_rolagem() {
        let (_d, s) = store();
        let folha = P {
            tamanho: (1588, 6000),
            fabrica: Some(1),
            riscos: vec![Risco::em(100.0, 5000.0)],
            ..P::default()
        };
        let b = nota(&[folha, P::default()], &[]);
        let c = importar_nota(&s, "", &b, |_| None, 7).unwrap().caderno;
        assert_eq!((c.tipo, c.papel), (Tipo::Rolagem, Papel::Pautado));
        assert!(c.paginas.is_empty());
        assert_eq!(tinta_de(&s, &c)[0].origem, (-347.0, 2500.0));
    }

    #[test]
    fn nota_importada_antes_das_folhas_pode_ser_importada_de_novo() {
        let (_d, s) = store();
        let b = nota(
            &[P {
                riscos: vec![Risco::em(0.0, 0.0)],
                ..P::default()
            }],
            &[],
        );
        let origem = cadernos::origem_de(&b);
        // como a versão 2 gravava: sem tipo nem páginas
        let velho = uuid::Uuid::new_v4();
        let pasta = s.root().join("cadernos").join(velho.to_string());
        std::fs::create_dir_all(&pasta).unwrap();
        let json = serde_json::json!({
            "version": 2, "id": velho, "titulo": "", "criadoEm": 5, "alteradoEm": 6,
            "papel": "liso", "origem": origem
        });
        std::fs::write(pasta.join("caderno.json"), json.to_string()).unwrap();
        assert_eq!(cadernos::ler(&s, velho).unwrap().origem, Some(origem));
        assert!(cadernos::achar_por_origem(&s, origem).unwrap().is_none());

        let novo = importar_nota(&s, "", &b, |_| None, 7).unwrap().caderno;
        let achado = cadernos::achar_por_origem(&s, origem).unwrap();
        assert_eq!(achado.map(|c| c.id), Some(novo.id));
        // o antigo pode ter escrita nova: fica onde estava
        assert!(cadernos::ler(&s, velho).is_ok());
    }

    #[test]
    fn dois_pdfs_na_mesma_nota_e_um_que_nao_abre() {
        let (_d, s) = store();
        let folha = |id| P {
            tamanho: (400, 500),
            partes: vec![(id, 0, [0, 0, 400, 500])],
            ..P::default()
        };
        let b = nota(&[folha(9), folha(4)], &[(4, b"%PDF"), (9, b"nada")]);
        let r = importar_nota(&s, "", &b, a4(1), 7).unwrap();
        let p = &r.caderno.paginas;
        assert_eq!(r.fora.pdfs, 1);
        assert!(p[0].branca);
        assert_eq!(
            p[1].fonte,
            Some(Fonte {
                arquivo: 1,
                pagina: 0
            })
        );
        let segundo = cadernos::caminho_pdf(&s, r.caderno.id, 1);
        assert_eq!(std::fs::read(segundo).unwrap(), b"%PDF");
    }

    #[test]
    fn tinta_clara_de_papel_escuro_fica_visivel() {
        let (_d, s) = store();
        let com = |cor| Risco {
            cor: Some(cor),
            ..Risco::em(0.0, 0.0)
        };
        let folha = P {
            escura: true,
            riscos: vec![
                com([255, 255, 255, 255]),
                com([200, 0, 0, 255]),
                com([190, 220, 255, 255]),
            ],
            ..P::default()
        };
        let r = importar_nota(&s, "", &nota(&[folha], &[]), |_| None, 7).unwrap();
        let c: Vec<_> = tinta_de(&s, &r.caderno).iter().map(|t| t.cor).collect();
        assert_eq!(c, [0, 0xC8_0000, 0x00_1E41]);
        assert_eq!(r.caderno.cor, Cor::Escura);
    }

    #[test]
    fn arquivo_ruim_nao_deixa_caderno() {
        let (_d, s) = store();
        for b in [&b"nada"[..], &zipar(&[("outro.txt", b"x")])] {
            assert!(importar_nota(&s, "", b, |_| None, 7).is_err());
        }
        assert!(cadernos::listar(&s).unwrap().is_empty());
    }

    #[test]
    fn titulo_perde_so_a_data_do_samsung_notes() {
        assert_eq!(titulo_de("Aula 3_261222_104512"), "Aula 3");
        assert_eq!(titulo_de("a_b_261222_104512"), "a_b");
        assert_eq!(titulo_de("prova_2026_final"), "prova_2026_final");
        assert_eq!(titulo_de("_261222_104512"), "_261222_104512");
    }

    #[test]
    fn a_espessura_cresce_com_a_pressao() {
        assert!((fracao(0.0) - 0.59).abs() < 1e-6 && (fracao(1.0) - 0.96).abs() < 1e-6);
        assert!((0..20).all(|i| fracao(i as f32 / 20.0) <= fracao((i + 1) as f32 / 20.0)));
    }

    /// Confere notas de verdade, que não entram no repositório: `FULLPEN_AMOSTRAS=<pasta com .sdocx>
    /// cargo test --release -p fullpen-core -- --ignored --nocapture amostras`. Só mostra contagens.
    #[test]
    #[ignore = "precisa de notas reais"]
    fn amostras() {
        let Some(dir) = std::env::var_os("FULLPEN_AMOSTRAS") else {
            return;
        };
        let (_d, s) = store();
        let (mut notas, mut tracos, mut bytes, mut falhas) = (0, 0, 0, 0);
        let mut fora = Fora::default();
        let mut tipos = std::collections::BTreeMap::<String, u32>::new();
        let mut pior = std::time::Duration::ZERO;
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let b = std::fs::read(e.path()).unwrap();
            let t = std::time::Instant::now();
            let Ok(r) = importar_nota(
                &s,
                "",
                &b,
                |_| Some(vec![Pagina::nova(794.0, 1123.0); 9000]),
                7,
            ) else {
                falhas += 1;
                continue;
            };
            pior = pior.max(t.elapsed());
            let lida = cadernos::ler_tinta(&s, r.caderno.id).unwrap();
            notas += 1;
            bytes += lida.len();
            tracos += tinta::dividir_tracos(&lida).unwrap().len();
            fora.objetos += r.fora.objetos;
            fora.tracos += r.fora.tracos;
            fora.folhas += r.fora.folhas;
            fora.pdfs += r.fora.pdfs;
            fora.modelos += r.fora.modelos;
            *tipos
                .entry(format!(
                    "{:?} {:?} {:?}",
                    r.caderno.tipo, r.caderno.papel, r.caderno.cor
                ))
                .or_insert(0) += 1;
        }
        println!(
            "{notas} notas, {falhas} falhas, {tracos} traços, {bytes} bytes, pior {pior:?}, {fora:?}, {tipos:#?}"
        );
    }
}
