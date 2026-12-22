//! A tinta em vetor. A espessura varia ao longo do traço, e o PDF só tem linhas de espessura fixa:
//! cada traço vira trechos em que ela quase não muda, com pontas redondas que se sobrepõem.

use super::{Caixa, cor_no_papel};
use crate::error::Result;
use crate::tinta::{self, PONTO, TRACO_CABECALHO};
use krilla::blend::BlendMode;
use krilla::color::rgb;
use krilla::geom::PathBuilder;
use krilla::num::NormalizedF32;
use krilla::paint::{Fill, LineCap, LineJoin, Stroke};
use krilla::surface::Surface;
use std::f32::consts::{PI, TAU};

const LAPIS: u8 = 2;
const MARCA_TEXTO: u8 = 3;

pub(super) struct Traco {
    caneta: u8,
    cor: u32,
    origem: (f64, f64),
    /// x, y, raio e opacidade, relativos à origem.
    pontos: Vec<[f32; 4]>,
    pub caixa: Caixa,
}

/// `bytes`: o que `cadernos::ler_tinta` devolve, na ordem de desenho.
pub(super) fn ler(bytes: &[u8]) -> Result<Vec<Traco>> {
    let f32_em = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
    let f64_em = |b: &[u8]| f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
    Ok(tinta::dividir_tracos(bytes)?
        .into_iter()
        .map(|(_, t)| {
            let origem = (f64_em(&t[16..24]), f64_em(&t[24..32]));
            let pontos: Vec<[f32; 4]> = t[TRACO_CABECALHO..]
                .as_chunks::<PONTO>()
                .0
                .iter()
                .map(|p| [0, 4, 8, 12].map(|i| f32_em(&p[i..i + 4])))
                .collect();
            let mut caixa = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
            for [x, y, r, _] in pontos.iter().map(|p| p.map(f64::from)) {
                caixa[0] = caixa[0].min(origem.0 + x - r);
                caixa[1] = caixa[1].min(origem.1 + y - r);
                caixa[2] = caixa[2].max(origem.0 + x + r);
                caixa[3] = caixa[3].max(origem.1 + y + r);
            }
            Traco {
                caneta: t[4],
                cor: u32::from_le_bytes([t[8], t[9], t[10], t[11]]),
                origem,
                pontos,
                caixa,
            }
        })
        .filter(|t| t.caixa.iter().all(|v| v.is_finite()))
        .collect())
}

/// `canto`: o do mundo que é a origem da página.
pub(super) fn pintar(s: &mut Surface, tracos: &[&Traco], canto: (f64, f64), escuro: bool) {
    // como na tela: o marca-texto por baixo, sem escurecer onde passa duas vezes
    s.push_blend_mode(if escuro {
        BlendMode::Lighten
    } else {
        BlendMode::Darken
    });
    for t in tracos.iter().filter(|t| t.caneta == MARCA_TEXTO) {
        linhas(s, &t.no_papel(canto), cor_da_marca(t.cor, escuro));
    }
    s.pop();
    for t in tracos.iter().filter(|t| t.caneta != MARCA_TEXTO) {
        let cor = cor_no_papel(t.cor, escuro);
        if t.caneta == LAPIS {
            grafite(s, &t.no_papel(canto), cor);
        } else {
            linhas(s, &t.no_papel(canto), cor);
        }
    }
}

/// A mesma conta do shader em `ui/src/cadernos/pintor.ts`.
fn cor_da_marca(cor: u32, escuro: bool) -> rgb::Color {
    let c = [(cor >> 16) & 255, (cor >> 8) & 255, cor & 255].map(|v| v as f32);
    let [r, g, b] = c.map(|v| {
        let v = if escuro {
            v * 0.42
        } else {
            v + (255.0 - v) * 0.25
        };
        v.round() as u8
    });
    rgb::Color::new(r, g, b)
}

impl Traco {
    fn no_papel(&self, canto: (f64, f64)) -> Vec<[f32; 4]> {
        let (dx, dy) = (
            (self.origem.0 - canto.0) as f32,
            (self.origem.1 - canto.1) as f32,
        );
        self.pontos
            .iter()
            .map(|[x, y, r, a]| [x + dx, y + dy, r.max(0.05), *a])
            .collect()
    }
}

/// Trechos seguidos cuja espessura quase não muda: (espessura, primeiro ponto, último ponto).
fn trechos(pontos: &[[f32; 4]]) -> Vec<(f32, usize, usize)> {
    let mut out: Vec<(f32, usize, usize)> = Vec::new();
    for i in 1..pontos.len() {
        let largura = pontos[i - 1][2] + pontos[i][2];
        match out.last_mut() {
            Some((w, _, fim)) if (*w - largura).abs() <= (*w * 0.04).max(0.06) => *fim = i,
            _ => out.push((largura, i - 1, i)),
        }
    }
    if out.is_empty() && !pontos.is_empty() {
        out.push((pontos[0][2] * 2.0, 0, 0));
    }
    out
}

fn linhas(s: &mut Surface, pontos: &[[f32; 4]], cor: rgb::Color) {
    s.set_fill(None);
    for (largura, de, ate) in trechos(pontos) {
        let mut b = PathBuilder::new();
        let [x, y, ..] = pontos[de];
        b.move_to(x, y);
        for [x, y, ..] in &pontos[de + 1..=ate] {
            b.line_to(*x, *y);
        }
        // um pingo: sem comprimento nenhum, alguns leitores não desenham nada
        if pontos[de..=ate].iter().all(|p| p[0] == x && p[1] == y) {
            b.line_to(x + 0.01, y);
        }
        let Some(path) = b.finish() else { continue };
        s.set_stroke(Some(Stroke {
            paint: cor.into(),
            width: largura,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Default::default()
        }));
        s.draw_path(&path);
    }
}

/// O lápis é transparente: tudo num preenchimento só, senão cada emenda ficaria mais escura.
fn grafite(s: &mut Surface, pontos: &[[f32; 4]], cor: rgb::Color) {
    let mut b = PathBuilder::new();
    let n = pontos.len();
    for i in 0..n.max(2) - 1 {
        contorno(&mut b, pontos[i], pontos[(i + 1).min(n - 1)]);
    }
    let Some(path) = b.finish() else { return };
    let media = pontos.iter().map(|p| p[3]).sum::<f32>() / n as f32;
    s.set_stroke(None);
    s.set_fill(Some(Fill {
        paint: cor.into(),
        opacity: NormalizedF32::new((media * 0.8).clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ONE),
        ..Default::default()
    }));
    s.draw_path(&path);
}

/// O contorno de dois círculos ligados. Sempre no mesmo sentido: os que se sobrepõem se somam.
fn contorno(b: &mut PathBuilder, p: [f32; 4], q: [f32; 4]) {
    const LADOS: usize = 6;
    let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
    let d = dx.hypot(dy);
    let (eixo, abertura) = if d <= (p[2] - q[2]).abs() {
        // um dentro do outro: só o maior
        let m = if p[2] > q[2] { p } else { q };
        for i in 0..LADOS * 2 {
            let a = TAU * i as f32 / (LADOS * 2) as f32;
            ponto(b, i == 0, m, a);
        }
        b.close();
        return;
    } else {
        (dy.atan2(dx), ((p[2] - q[2]) / d).acos())
    };
    for i in 0..=LADOS {
        let u = i as f32 / LADOS as f32;
        ponto(b, i == 0, q, eixo - abertura + 2.0 * abertura * u);
    }
    for i in 0..=LADOS {
        let u = i as f32 / LADOS as f32;
        ponto(b, false, p, eixo + abertura + 2.0 * (PI - abertura) * u);
    }
    b.close();
}

fn ponto(b: &mut PathBuilder, primeiro: bool, c: [f32; 4], a: f32) {
    let (x, y) = (c[0] + c[2] * a.cos(), c[1] + c[2] * a.sin());
    if primeiro {
        b.move_to(x, y);
    } else {
        b.line_to(x, y);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_espessura_so_abre_trecho_quando_muda() {
        let p = |x: f32, r: f32| [x, 0.0, r, 1.0];
        let igual: Vec<_> = (0..50).map(|i| p(i as f32, 2.0)).collect();
        assert_eq!(trechos(&igual), [(4.0, 0, 49)]);
        let cresce: Vec<_> = (0..5).map(|i| p(i as f32, 1.0 + i as f32)).collect();
        let t = trechos(&cresce);
        assert_eq!(t.len(), 4);
        // sem falha entre um trecho e o próximo
        assert!(t.windows(2).all(|w| w[0].2 == w[1].1));
        assert_eq!(trechos(&[p(0.0, 1.5)]), [(3.0, 0, 0)]);
    }
}
