//! Um arquivo `.page`: o cabeçalho da folha e os objetos das camadas.

use super::leitor::Leitor;
use super::{Caneta, Fora, Modelo, Parte, Traco};
use std::collections::HashMap;

pub type Nomes = HashMap<u32, String>;

const TRACO: u8 = 1;
const TRACO_V2: u8 = 15;
/// Profundidade máxima de objetos agrupados.
const NIVEIS: u8 = 16;

pub struct Cabecalho {
    pub largura: f64,
    pub altura: f64,
    /// Papel escuro: a tinta clara precisa virar escura no papel claro.
    pub escura: bool,
    pub modelo: Modelo,
    /// O id da mídia em `Parte::pdf` ainda é o do arquivo.
    pub partes: Vec<Parte>,
}

/// ```text
/// u32 posição das camadas | u32 posição das propriedades | bandeiras | bandeiras (quais propriedades)
/// u32 orientação | u32 largura | u32 altura | ...
/// ```
/// As propriedades vêm na ordem dos bits: 0 caixa do desenho, 2 modelo da folha, 3, 4, 5 cor do
/// papel, 6, 8 lista de páginas de PDF, 9 modelo de fábrica (1 é a folha pautada, medida em
/// `PAUTA` de `ui/src/cadernos/paginas.ts`; 7 e 12 existem e não foram identificados), 10 cache da imagem.
/// O modelo do bit 2 é um arquivo de imagem que a pessoa escolheu.
pub fn cabecalho(b: &[u8]) -> Option<Cabecalho> {
    let mut l = Leitor::em(b, 4);
    let propriedades = l.tamanho()?;
    l.bandeiras()?;
    let tem = l.bandeiras()?;
    l.u32()?;
    let (largura, altura) = (l.u32()?, l.u32()?);
    if largura == 0 || altura == 0 {
        return None;
    }
    let mut c = Cabecalho {
        largura: f64::from(largura),
        altura: f64::from(altura),
        escura: false,
        modelo: Modelo::Liso,
        partes: Vec::new(),
    };
    let bit = |n: u32| tem >> n & 1 == 1;
    let mut l = Leitor::em(b, propriedades);
    if bit(0) {
        l.bytes(32)?;
    }
    if bit(1) {
        return None; // nunca visto: o que vem depois não teria posição conhecida
    }
    if bit(2) && !l.texto()?.is_empty() {
        c.modelo = Modelo::Outro;
    }
    if bit(3) {
        l.u32()?;
    }
    if bit(4) {
        l.u32()?;
    }
    if bit(5) {
        let cor = l.bytes(4)?;
        c.escura = cor[3] > 0 && luz(cor[2], cor[1], cor[0]) < 0.35;
    }
    if bit(6) {
        l.u32()?;
    }
    if bit(7) {
        return None;
    }
    if bit(8) {
        for _ in 0..l.u16()? {
            let (pdf, pagina) = (l.u32()?, l.u32()?);
            let mut r = [0.0; 4];
            for v in &mut r {
                *v = f64::from(l.u32()?.cast_signed());
            }
            if r[2] > r[0] && r[3] > r[1] {
                c.partes.push(Parte {
                    pdf,
                    pagina,
                    area: r,
                });
            }
        }
    }
    // sem ele a folha continua boa: só perde as linhas
    if bit(9) {
        c.modelo = match l.u32() {
            None | Some(0) => c.modelo,
            Some(1) => Modelo::Pautado,
            Some(_) => Modelo::Outro,
        };
    }
    Some(c)
}

/// Claridade percebida, de 0 a 1.
pub fn luz(r: u8, g: u8, b: u8) -> f32 {
    (0.299 * f32::from(r) + 0.587 * f32::from(g) + 0.114 * f32::from(b)) / 255.0
}

/// Lê os traços de todas as camadas. O que não for traço entra na conta de `fora`. `None`: a folha
/// se perdeu no meio; o que já foi lido fica em `out`.
pub fn tracos(b: &[u8], nomes: &Nomes, out: &mut Vec<Traco>, fora: &mut Fora) -> Option<()> {
    let ini = Leitor::em(b, 0).tamanho()?;
    let mut l = Leitor::em(b, ini);
    let camadas = l.u16()?;
    l.u16()?;
    for _ in 0..camadas {
        l.bytes(11)?;
        let tem = l.u8()?;
        l.u32()?;
        if tem & 1 != 0 {
            l.u8()?;
        }
        if tem & 2 != 0 {
            l.u32()?;
        }
        for bit in [4, 8] {
            if tem & bit != 0 {
                l.texto()?;
            }
        }
        if tem & 16 != 0 {
            l.bytes(8)?;
        }
        if tem & 32 != 0 {
            l.u32()?;
        }
        for _ in 0..l.u32()? {
            objeto(&mut l, nomes, out, fora, 0)?;
        }
        l.bytes(32)?; // resumo da camada
    }
    Some(())
}

fn objeto(
    l: &mut Leitor,
    nomes: &Nomes,
    out: &mut Vec<Traco>,
    fora: &mut Fora,
    nivel: u8,
) -> Option<()> {
    let tipo = l.u8()?;
    let filhos = l.u16()?;
    let tam = l.tamanho()?;
    let corpo = l.bytes(tam)?;
    if tipo == TRACO || tipo == TRACO_V2 {
        match traco(corpo, nomes) {
            Some(t) => out.push(t),
            None => fora.tracos += 1,
        }
    } else if filhos == 0 {
        fora.objetos += 1;
    }
    if filhos > 0 && nivel >= NIVEIS {
        return None;
    }
    for _ in 0..filhos {
        objeto(l, nomes, out, fora, nivel + 1)?;
    }
    Some(())
}

/// Deslocamento: 10 bits de inteiro, 5 de fração e o sinal no bit 15 (não é complemento de dois).
fn passo(v: u16) -> f64 {
    let m = f64::from(v & 0x7FFF) / 32.0;
    if v >> 15 == 1 { -m } else { m }
}

/// Variação de pressão: 3 bits de inteiro, 12 de fração e o sinal no bit 15.
fn variacao(v: u16) -> f32 {
    let m = f32::from(v & 0x7FFF) / 4096.0;
    if v >> 15 == 1 { -m } else { m }
}

/// ```text
/// objeto: u32 posição do bloco do traço | u16 | u32 | bandeiras | bandeiras | u32 versão
///         u16 n, n bytes de uuid | u64 instante | 4 f64 caixa | 5 bytes
///         com o bit 0 das bandeiras, f32 giro em graus | ...
/// bloco:  u32 | u16 | u32 | bandeiras | bandeiras (quais campos)
///         u16 n | f64 x | f64 y | n-1 pares de deslocamento
///         f32 pressão, n-1 variações | u32 tempo, n-1 intervalos
///         com o bit 2 das bandeiras, mais duas listas iguais (inclinação e orientação)
///         u16 | campos de 4 bytes: 1 ajuste, 2 cor (BGRA), 3 espessura, 7 caneta, ...
/// ```
/// Os pontos já estão girados; a caixa, não (é o que acontece nas retas endireitadas).
/// Sem o campo da cor, a tinta é preta.
fn traco(o: &[u8], nomes: &Nomes) -> Option<Traco> {
    let mut l = Leitor::em(o, 0);
    let bloco = l.tamanho()?;
    l.bytes(6)?;
    l.bandeiras()?;
    let tem = l.bandeiras()?;
    l.u32()?;
    let uuid = usize::from(l.u16()?);
    l.bytes(uuid + 8)?;
    let caixa = [l.f64()?, l.f64()?, l.f64()?, l.f64()?];
    l.bytes(5)?;
    let giro = if tem & 1 == 1 { l.f32()? } else { 0.0 };

    let mut l = Leitor::em(o, bloco);
    l.bytes(10)?;
    let modo = l.bandeiras()?;
    let campos = l.bandeiras()?;
    let n = usize::from(l.u16()?);
    let resto = n.checked_sub(1)?;
    let (mut x, mut y) = (l.f64()?, l.f64()?);
    let mut pontos = Vec::with_capacity(n);
    pontos.push([x, y, 0.0, 0.0]);
    for _ in 0..resto {
        x += passo(l.u16()?);
        y += passo(l.u16()?);
        pontos.push([x, y, 0.0, 0.0]);
    }
    let mut pressao = l.f32()?;
    for (i, p) in pontos.iter_mut().enumerate() {
        if i > 0 {
            pressao += variacao(l.u16()?);
        }
        p[2] = f64::from(pressao.clamp(0.0, 1.0));
    }
    let mut tempo = f64::from(l.u32()?);
    for (i, p) in pontos.iter_mut().enumerate() {
        if i > 0 {
            tempo += f64::from(l.u16()?);
        }
        p[3] = tempo;
    }
    if modo & 4 != 0 {
        l.bytes(2 * (4 + 2 * resto))?;
    }
    // a caixa é gravada à parte das posições: se não bater, o formato mudou e o desenho sairia errado
    if !confere(&pontos, caixa, f64::from(giro)) {
        return None;
    }

    l.u16()?;
    let mut t = Traco {
        caneta: Caneta::Tinteiro,
        cor: [0, 0, 0],
        opacidade: 1.0,
        largura: 0.0,
        pontos,
    };
    let mut nome = None;
    for bit in (0..8).filter(|b| campos >> b & 1 == 1) {
        match bit {
            2 => {
                let c = l.bytes(4)?;
                t.cor = [c[2], c[1], c[0]];
                t.opacidade = f32::from(c[3]) / 255.0;
            }
            3 => t.largura = l.f32()?,
            7 => nome = nomes.get(&l.u32()?),
            _ => drop(l.u32()?),
        }
    }
    if !(t.largura > 0.0 && t.largura < 2000.0) {
        return None;
    }
    t.caneta = Caneta::de(nome.map_or("", String::as_str), t.opacidade);
    Some(t)
}

fn confere(pontos: &[[f64; 4]], caixa: [f64; 4], giro: f64) -> bool {
    let (sen, cos) = (-giro).to_radians().sin_cos();
    let meio = (
        f64::midpoint(caixa[0], caixa[2]),
        f64::midpoint(caixa[1], caixa[3]),
    );
    let mut c = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for p in pontos {
        let (dx, dy) = (p[0] - meio.0, p[1] - meio.1);
        let (x, y) = (meio.0 + dx * cos - dy * sen, meio.1 + dx * sen + dy * cos);
        c = [c[0].min(x), c[1].min(y), c[2].max(x), c[3].max(y)];
    }
    let folga = 2.0 + 0.02 * (caixa[2] - caixa[0]).max(caixa[3] - caixa[1]);
    // comparação escrita para que NaN reprove
    c.iter().zip(caixa).all(|(a, b)| (a - b).abs() <= folga)
}
