//! Monta um `.sdocx` mínimo para os testes, com o mesmo arranjo das notas reais.

use super::*;
use std::io::Write;

pub struct Risco {
    pub x: f64,
    pub y: f64,
    /// RGBA. `None`: o campo não é gravado, como o Samsung Notes faz com a tinta preta.
    pub cor: Option<[u8; 4]>,
    /// Bytes das bandeiras de campos: 2 ou 4.
    pub curto: bool,
    pub caneta: u32,
    /// Estraga a caixa, como faria uma mudança de formato.
    pub torto: bool,
    /// Grava a caixa deitada e o giro à parte, como nas retas endireitadas.
    pub girado: bool,
}

impl Risco {
    /// Reta de 11 pontos, 20 para a direita e 10 para cima, com espessura 6.
    pub fn em(x: f64, y: f64) -> Self {
        Self {
            x,
            y,
            cor: None,
            curto: false,
            caneta: 0,
            torto: false,
            girado: false,
        }
    }
}

pub struct Pagina {
    pub tamanho: (u32, u32),
    pub escura: bool,
    /// Imagem escolhida pela pessoa.
    pub modelo: Option<&'static str>,
    /// Modelo de fábrica: 1 é a folha pautada.
    pub fabrica: Option<u32>,
    /// Id da mídia, página e área.
    pub partes: Vec<(u32, u32, [i32; 4])>,
    pub riscos: Vec<Risco>,
    /// Objetos que não são traço.
    pub outros: usize,
}

impl Default for Pagina {
    fn default() -> Self {
        Self {
            tamanho: (1080, 1527),
            escura: false,
            modelo: None,
            fabrica: None,
            partes: Vec::new(),
            riscos: Vec::new(),
            outros: 0,
        }
    }
}

fn texto(s: &str) -> Vec<u8> {
    let u: Vec<u16> = s.encode_utf16().collect();
    let mut b = (u.len() as u16).to_le_bytes().to_vec();
    b.extend(u.iter().flat_map(|c| c.to_le_bytes()));
    b
}

fn objeto(tipo: u8, corpo: &[u8]) -> Vec<u8> {
    let mut b = vec![tipo, 0, 0];
    b.extend((corpo.len() as u32).to_le_bytes());
    b.extend(corpo);
    b
}

fn traco(r: &Risco) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend([0; 10]);
    b.extend([2, 0xBE, 1, 4, u8::from(r.girado), 0x60, 0, 0]);
    b.extend(4000u32.to_le_bytes());
    b.extend([2, 0, b'i', b'd']);
    b.extend([0; 8]);
    let dir = r.x + if r.torto { 900.0 } else { 20.0 };
    let mut caixa = [r.x, r.y - 10.0, dir, r.y];
    let giro = -(0.5f64.atan());
    if r.girado {
        let (x, y, meia) = (r.x + 10.0, r.y - 5.0, 125f64.sqrt());
        caixa = [x - meia, y - 0.5, x + meia, y + 0.5];
    }
    for v in caixa {
        b.extend(v.to_le_bytes());
    }
    b.extend([0; 5]);
    if r.girado {
        b.extend((giro.to_degrees() as f32).to_le_bytes());
    }
    let bloco = b.len() as u32;
    b[..4].copy_from_slice(&bloco.to_le_bytes());

    b.extend([0; 10]);
    b.extend([2, 0x25, 0]);
    let campos: u16 = 0x258A | if r.cor.is_some() { 4 } else { 0 };
    b.push(if r.curto { 2 } else { 4 });
    b.extend(campos.to_le_bytes());
    if !r.curto {
        b.extend([0, 0]);
    }
    b.extend(11u16.to_le_bytes());
    b.extend(r.x.to_le_bytes());
    b.extend(r.y.to_le_bytes());
    for _ in 0..10 {
        b.extend(64u16.to_le_bytes()); // +2
        b.extend((0x8000u16 | 32).to_le_bytes()); // -1
    }
    b.extend(0.5f32.to_le_bytes());
    b.extend([0; 20]);
    b.extend(0u32.to_le_bytes());
    b.extend([2, 0].repeat(10));
    b.extend([0; 48]); // inclinação e orientação
    b.extend([2, 0]);
    b.extend(1u32.to_le_bytes());
    if let Some([r, g, b_, a]) = r.cor {
        b.extend([b_, g, r, a]);
    }
    b.extend(6.0f32.to_le_bytes());
    b.extend(r.caneta.to_le_bytes());
    b.extend([0; 12 + 32]);
    b
}

fn folha(p: &Pagina) -> Vec<u8> {
    let mut b = vec![0; 8];
    b.extend([4, 0, 0, 0, 0]);
    let mut tem = 0x60u32;
    if p.modelo.is_some() {
        tem |= 0xC;
    }
    if !p.partes.is_empty() {
        tem |= 0x100;
    }
    if p.fabrica.is_some() {
        tem |= 0x200;
    }
    b.push(4);
    b.extend(tem.to_le_bytes());
    b.extend([0; 4]);
    b.extend(p.tamanho.0.to_le_bytes());
    b.extend(p.tamanho.1.to_le_bytes());
    b.extend([0; 40]);
    let propriedades = b.len() as u32;
    if let Some(m) = p.modelo {
        b.extend(texto(m));
        b.extend([0; 4]);
    }
    b.extend(if p.escura {
        [1, 1, 1, 255]
    } else {
        [252, 252, 252, 255]
    });
    b.extend(p.tamanho.0.to_le_bytes());
    if !p.partes.is_empty() {
        b.extend((p.partes.len() as u16).to_le_bytes());
        for (id, pagina, area) in &p.partes {
            b.extend(id.to_le_bytes());
            b.extend(pagina.to_le_bytes());
            b.extend(area.iter().flat_map(|v| v.to_le_bytes()));
        }
    }
    if let Some(m) = p.fabrica {
        b.extend(m.to_le_bytes());
    }
    let camadas = b.len() as u32;
    b[..4].copy_from_slice(&camadas.to_le_bytes());
    b[4..8].copy_from_slice(&propriedades.to_le_bytes());
    b.extend([1, 0, 0, 0]);
    b.extend([0; 16]);
    b.extend(((p.riscos.len() + p.outros) as u32).to_le_bytes());
    for r in &p.riscos {
        b.extend(objeto(1, &traco(r)));
    }
    for _ in 0..p.outros {
        b.extend(objeto(3, b"imagem"));
    }
    b.extend([0; 32]);
    b
}

pub fn zipar(arquivos: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (nome, b) in arquivos {
        let o = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        z.start_file(*nome, o).unwrap();
        z.write_all(b).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// As folhas vão para o ZIP em ordem contrária: quem manda é `pageIdInfo.dat`.
pub fn nota(paginas: &[Pagina], pdfs: &[(u32, &[u8])]) -> Vec<u8> {
    let mut tabela = 3u16.to_le_bytes().to_vec();
    for (id, s) in [
        (0u32, "com.samsung.android.sdk.pen.pen.preload.FountainPen"),
        (1, "18;0;100;"),
        (
            4,
            "com.samsung.android.sdk.pen.pen.preload.StraightHighlighter",
        ),
    ] {
        tabela.extend(id.to_le_bytes());
        tabela.extend(texto(s));
    }
    let mut note = vec![7; 100];
    note.extend((tabela.len() as u32).to_le_bytes());
    note.extend(tabela);
    note.extend([0; 50]);

    let mut ids = vec![0; 32];
    ids.extend((paginas.len() as u16).to_le_bytes());
    for i in 0..paginas.len() {
        ids.extend(texto(&format!("p{i}")));
        ids.extend([0; 32]);
    }
    let mut info = 4000u32.to_le_bytes().to_vec();
    info.extend((pdfs.len() as u16).to_le_bytes());
    for (id, _) in pdfs {
        let mut item = id.to_le_bytes().to_vec();
        item.extend(texto(&format!("{id}@a.pdf")));
        item.extend([0; 75]);
        info.extend((item.len() as u32).to_le_bytes());
        info.extend(item);
    }
    let mut arquivos = vec![
        ("note.note".to_string(), note),
        ("pageIdInfo.dat".to_string(), ids),
        ("media/mediaInfo.dat".to_string(), info),
    ];
    for (i, p) in paginas.iter().enumerate().rev() {
        arquivos.push((format!("p{i}.page"), folha(p)));
    }
    for (id, b) in pdfs {
        arquivos.push((format!("media/{id}@a.pdf"), b.to_vec()));
    }
    let refs: Vec<(&str, &[u8])> = arquivos.iter().map(|(n, b)| (n.as_str(), &b[..])).collect();
    zipar(&refs)
}

#[test]
fn le_cor_caneta_e_pressao_nos_dois_tamanhos_de_bandeira() {
    for curto in [false, true] {
        let marca = Risco {
            cor: Some([10, 20, 30, 115]),
            curto,
            caneta: 4,
            ..Risco::em(5.0, 50.0)
        };
        let preto = Risco {
            curto,
            ..Risco::em(5.0, 50.0)
        };
        let p = Pagina {
            modelo: Some("modelo de folha"),
            riscos: vec![marca, preto],
            ..Pagina::default()
        };
        let n = ler(&nota(&[p], &[])).unwrap();
        let t = &n.folhas[0].tracos;
        assert_eq!((t[0].caneta, t[0].cor), (Caneta::Marca, [10, 20, 30]));
        assert_eq!((t[1].caneta, t[1].cor), (Caneta::Tinteiro, [0, 0, 0]));
        assert_eq!(t[1].opacidade, 1.0);
        assert_eq!(t[0].pontos.len(), 11);
        assert_eq!(t[0].pontos[10], [25.0, 40.0, 0.5, 20.0]);
        // a imagem de fundo não vem, e a pessoa fica sabendo
        assert_eq!(n.folhas[0].modelo, Modelo::Outro);
        let fora = Fora {
            modelos: 1,
            ..Fora::default()
        };
        assert_eq!(n.fora, fora);
    }
}

#[test]
fn modelo_de_fabrica_vem_depois_dos_pdfs() {
    let com = |fabrica| Pagina {
        fabrica,
        partes: vec![(0, 0, [0, 0, 10, 10])],
        ..Pagina::default()
    };
    let paginas = [com(None), com(Some(0)), com(Some(1)), com(Some(12))];
    let n = ler(&nota(&paginas, &[(0, b"%PDF")])).unwrap();
    let m: Vec<_> = n.folhas.iter().map(|f| f.modelo).collect();
    assert_eq!(
        m,
        [Modelo::Liso, Modelo::Liso, Modelo::Pautado, Modelo::Outro]
    );
    assert_eq!(n.fora.modelos, 1);
}

#[test]
fn reta_endireitada_tem_a_caixa_deitada_e_o_giro_a_parte() {
    let reta = Risco {
        girado: true,
        ..Risco::em(300.0, 400.0)
    };
    let p = Pagina {
        riscos: vec![reta],
        ..Pagina::default()
    };
    let n = ler(&nota(&[p], &[])).unwrap();
    assert_eq!(n.fora, Fora::default());
    assert_eq!(n.folhas[0].tracos[0].pontos[10][..2], [320.0, 390.0]);
}

#[test]
fn o_que_nao_vem_e_contado() {
    let p = Pagina {
        riscos: vec![
            Risco {
                torto: true,
                ..Risco::em(0.0, 0.0)
            },
            Risco::em(0.0, 0.0),
        ],
        outros: 2,
        partes: vec![(8, 0, [0, 0, 10, 10])],
        ..Pagina::default()
    };
    let n = ler(&nota(&[p], &[])).unwrap();
    assert_eq!(n.folhas[0].tracos.len(), 1);
    assert!(n.folhas[0].partes.is_empty());
    let fora = Fora {
        objetos: 2,
        tracos: 1,
        folhas: 0,
        pdfs: 1,
        modelos: 0,
    };
    assert_eq!(n.fora, fora);
}

#[test]
fn arquivo_cortado_em_qualquer_ponto_nao_causa_panico() {
    let p = Pagina {
        riscos: vec![Risco::em(0.0, 0.0)],
        partes: vec![(0, 0, [0, 0, 10, 10])],
        ..Pagina::default()
    };
    let inteira = folha(&p);
    let mut fora = Fora::default();
    for n in 0..inteira.len() {
        let b = &inteira[..n];
        let _ = pagina::cabecalho(b);
        assert!(pagina::tracos(b, &Nomes::new(), &mut Vec::new(), &mut fora).is_none());
    }
    // e com bytes trocados, inclusive nos campos de tamanho
    for i in 0..inteira.len() {
        let mut b = inteira.clone();
        b[i] = 0xFF;
        let _ = pagina::cabecalho(&b);
        let _ = pagina::tracos(&b, &Nomes::new(), &mut Vec::new(), &mut fora);
    }
}
