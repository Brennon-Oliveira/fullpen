// Página de PDF em PNG. O Windows desenha em faixas de até `FAIXA` linhas, e elas vão direto para o
// compressor: uma rolagem comprida não precisa caber inteira na memória, nem num bloco só.

use crate::error::{IpcError, IpcResult};
use crate::pdf::{Documento, Recorte};

/// Pixels por unidade da página (1/96 de polegada): 192 por polegada.
const ESCALA: f32 = 2.0;
const LARGURA_MAX: f32 = 4096.0;
const ALTURA_MAX: f32 = 24_000.0;
const FAIXA: u32 = 1024;

pub fn png(doc: &Documento, pagina: u32) -> IpcResult<Vec<u8>> {
    let paginas = doc.paginas()?;
    let p = paginas
        .get(pagina as usize)
        .ok_or_else(|| IpcError::not_found("pagina"))?;
    let escala = ESCALA
        .min(LARGURA_MAX / p.largura)
        .min(ALTURA_MAX / p.altura);
    let largura = ((p.largura * escala).round() as u32).max(1);
    let altura = ((p.altura * escala).round() as u32).max(1);
    let mut saida = Vec::new();
    let mut enc = png::Encoder::new(&mut saida, largura, altura);
    enc.set_color(png::ColorType::Rgb);
    enc.set_depth(png::BitDepth::Eight);
    let mut enc = enc.write_header()?;
    let mut fluxo = enc.stream_writer()?;
    let por_linha = p.altura / altura as f32;
    for y in (0..altura).step_by(FAIXA as usize) {
        let linhas = FAIXA.min(altura - y);
        let bmp = doc.desenhar(
            pagina,
            Recorte {
                x: 0.0,
                y: y as f32 * por_linha,
                largura: p.largura,
                altura: linhas as f32 * por_linha,
                largura_px: largura,
                altura_px: linhas,
            },
        )?;
        let rgb = rgb_do_bmp(&bmp)
            .map(|(rgb, w, h)| reduzir(rgb, [w, h], [largura as usize, linhas as usize]))
            .ok_or_else(|| IpcError::internal("imagem da página inesperada"))?;
        std::io::Write::write_all(&mut fluxo, &rgb).map_err(IpcError::internal)?;
    }
    fluxo.finish()?;
    enc.finish()?;
    Ok(saida)
}

/// As linhas de cima para baixo, em RGB, com a largura e a altura. `None`: não é BMP de 32 bits.
fn rgb_do_bmp(bmp: &[u8]) -> Option<(Vec<u8>, usize, usize)> {
    let i32_em = |i: usize| Some(i32::from_le_bytes(*bmp.get(i..)?.first_chunk()?));
    let h = i32_em(22)?;
    let largura = usize::try_from(i32_em(18)?).ok()?;
    let altura = h.unsigned_abs() as usize;
    let pixels = bmp.get(usize::try_from(i32_em(10)?).ok()?..)?;
    let passo = largura * 4;
    if passo == 0 || altura == 0 || bmp.get(28) != Some(&32) || pixels.len() < passo * altura {
        return None;
    }
    let mut rgb = Vec::with_capacity(largura * altura * 3);
    for y in 0..altura {
        // altura positiva: a primeira linha do arquivo é a de baixo
        let linha = if h > 0 { altura - 1 - y } else { y };
        for p in pixels[linha * passo..][..passo].as_chunks::<4>().0 {
            rgb.extend([p[2], p[1], p[0]]);
        }
    }
    Some((rgb, largura, altura))
}

/// Leva a imagem ao tamanho pedido, pela média do que cada pixel cobre. O Windows multiplica o
/// tamanho pela escala da tela: sem isto, o mesmo caderno sairia diferente em cada computador.
fn reduzir(rgb: Vec<u8>, de: [usize; 2], para: [usize; 2]) -> Vec<u8> {
    if de == para {
        return rgb;
    }
    let (colunas, linhas) = (pesos(de[0], para[0]), pesos(de[1], para[1]));
    let mut saida = Vec::with_capacity(para[0] * para[1] * 3);
    let mut soma = vec![0f32; de[0] * 3];
    for (y, ws) in &linhas {
        soma.fill(0.0);
        for (k, w) in ws.iter().enumerate() {
            let linha = &rgb[(y + k) * de[0] * 3..][..de[0] * 3];
            for (s, v) in soma.iter_mut().zip(linha) {
                *s += f32::from(*v) * w;
            }
        }
        for (x, ws) in &colunas {
            for c in 0..3 {
                let v: f32 = ws
                    .iter()
                    .enumerate()
                    .map(|(k, w)| soma[(x + k) * 3 + c] * w)
                    .sum();
                saida.push(v.round() as u8);
            }
        }
    }
    saida
}

/// Para cada pixel de destino, o primeiro de origem e quanto pesa cada um a partir dele.
fn pesos(de: usize, para: usize) -> Vec<(usize, Vec<f32>)> {
    let r = de as f64 / para as f64;
    (0..para)
        .map(|i| {
            let (a, b) = (i as f64 * r, ((i + 1) as f64 * r).min(de as f64));
            let ini = (a as usize).min(de - 1);
            let fim = (b.ceil() as usize).clamp(ini + 1, de);
            let cobre = |k: usize| (b.min((k + 1) as f64) - a.max(k as f64)).max(1e-6);
            let total: f64 = (ini..fim).map(cobre).sum();
            (ini, (ini..fim).map(|k| (cobre(k) / total) as f32).collect())
        })
        .collect()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::commands::exportar::{Formato, fontes_do_sistema};
    use app_core::Store;
    use app_core::cadernos::{Papel, Tipo, criar};
    use app_core::exportar::{Fontes, Opcoes, escrever, reunir};
    use app_core::textos::{Texto, gravar};

    #[test]
    fn reduz_pela_media_e_deixa_igual_o_que_ja_tem_o_tamanho() {
        let cinza = |v: &[u8]| v.iter().flat_map(|v| [*v; 3]).collect::<Vec<_>>();
        let quatro = cinza(&[0, 100, 200, 100]);
        assert_eq!(reduzir(quatro.clone(), [2, 2], [2, 2]), quatro);
        assert_eq!(reduzir(quatro, [2, 2], [1, 1]), cinza(&[100]));
        // três em dois: cada um fica com um inteiro e metade do vizinho
        assert_eq!(
            reduzir(cinza(&[0, 90, 240]), [3, 1], [2, 1]),
            cinza(&[30, 190])
        );
        assert_eq!(reduzir(cinza(&[7]), [1, 1], [2, 1]), cinza(&[7, 7]));
    }

    /// Uma rolagem com um bloco de texto escuro perto do fim, exportada inteira.
    #[test]
    fn a_rolagem_comprida_sai_inteira_e_sem_emenda() {
        let d = tempfile::tempdir().expect("pasta");
        let s = Store::open(d.path());
        let c = criar(&s, "", Tipo::Rolagem, Papel::Liso, 5).expect("caderno");
        let texto = Texto {
            id: 1,
            x: -300.0,
            y: 2500.0,
            largura: 600.0,
            altura: 270.0,
            tamanho: 200.0,
            cor: 0,
            negrito: true,
            texto: "MMM".into(),
        };
        gravar(&s, c.id, vec![texto]).expect("textos");
        let fonte = std::fs::read("C:/Windows/Fonts/segoeuib.ttf").expect("fonte");
        let fontes = Fontes {
            negrito: fonte,
            ..Default::default()
        };
        let o = Opcoes {
            inteira: true,
            ..Default::default()
        };
        let m = reunir(&s, c.id).expect("material");
        let pdf = escrever(&m, o, "a", &fontes, &|_, _| None)
            .expect("pdf")
            .pdf;
        let bytes = png(&Documento::abrir(&pdf).expect("abre"), 0).expect("png");

        let mut lido = png::Decoder::new(std::io::Cursor::new(bytes))
            .read_info()
            .expect("cabeçalho");
        let mut px = vec![0; lido.output_buffer_size().expect("tamanho")];
        let info = lido.next_frame(&mut px).expect("pixels");
        assert_eq!((info.width, info.height), (1588, 5604));
        let linhas: Vec<bool> = px
            .chunks(1588 * 3)
            .map(|l| l.iter().any(|v| *v < 128))
            .collect();
        let primeira = linhas.iter().position(|x| *x).expect("há tinta");
        let ultima = linhas.iter().rposition(|x| *x).expect("há tinta");
        // só o texto é escuro, no lugar dele: nenhuma linha falsa onde as faixas se juntam
        assert!(
            (5000..5604).contains(&primeira) && ultima < 5540,
            "{primeira} {ultima}"
        );
        assert!(linhas[primeira..=ultima].iter().all(|x| *x));
    }

    #[test]
    fn o_emoji_sai_com_as_cores_dele() {
        let d = tempfile::tempdir().expect("pasta");
        let s = Store::open(d.path());
        let c = criar(&s, "", Tipo::Folhas, Papel::Liso, 5).expect("caderno");
        let texto = Texto {
            id: 1,
            x: 50.0,
            y: 50.0,
            largura: 400.0,
            altura: 270.0,
            tamanho: 200.0,
            cor: 0,
            negrito: false,
            texto: "\u{1f600}".into(),
        };
        gravar(&s, c.id, vec![texto]).expect("textos");
        let fontes = fontes_do_sistema(Formato::Png);
        let m = reunir(&s, c.id).expect("material");
        let pdf = escrever(&m, Opcoes::default(), "a", &fontes, &|_, _| None)
            .expect("pdf")
            .pdf;
        let bytes = png(&Documento::abrir(&pdf).expect("abre"), 0).expect("png");
        let mut lido = png::Decoder::new(std::io::Cursor::new(bytes))
            .read_info()
            .expect("cabeçalho");
        let mut px = vec![0; lido.output_buffer_size().expect("tamanho")];
        lido.next_frame(&mut px).expect("pixels");
        let amarelos = px
            .as_chunks::<3>()
            .0
            .iter()
            .filter(|[r, g, b]| *r > 230 && *g > 160 && *b < 130)
            .count();
        assert!(amarelos > 20_000, "{amarelos}");
    }
}
