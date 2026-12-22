//! O texto digitado, com as fontes do sistema. A quebra de linha é a de `quebrar` em
//! `ui/src/cadernos/textos.ts`, medida com a mesma fonte e o mesmo kerning do navegador.

use super::cor_no_papel;
use crate::textos::Texto;
use krilla::geom::Point;
use krilla::paint::Fill;
use krilla::surface::Surface;
use krilla::text::{Font, TextDirection};
use rustybuzz::{Face, UnicodeBuffer};
use std::sync::Arc;

/// Altura da linha, em tamanhos de letra: `ENTRELINHA` em `ui/src/cadernos/textos.ts`.
const ENTRELINHA: f64 = 1.35;

/// Arquivos de fonte (TTF ou OTF). Quem chama os acha no sistema.
#[derive(Default)]
pub struct Fontes {
    pub normal: Vec<u8>,
    pub negrito: Vec<u8>,
    /// Para o que as duas não têm (emoji, símbolos), por ordem de preferência.
    pub reservas: Vec<Vec<u8>>,
}

struct Letra<'a> {
    face: Face<'a>,
    fonte: Font,
}

pub(super) struct Letras<'a> {
    normal: Vec<Letra<'a>>,
    negrito: Vec<Letra<'a>>,
}

fn abrir(bytes: &[u8]) -> Option<Letra<'_>> {
    Some(Letra {
        face: Face::from_slice(bytes, 0)?,
        fonte: Font::new(Arc::new(bytes.to_vec()).into(), 0)?,
    })
}

impl<'a> Letras<'a> {
    pub fn new(f: &'a Fontes) -> Self {
        let com_reservas = |principal: &'a Vec<u8>| {
            std::iter::once(principal)
                .chain(&f.reservas)
                .filter_map(|b| abrir(b))
                .collect()
        };
        Self {
            normal: com_reservas(&f.normal),
            negrito: com_reservas(&f.negrito),
        }
    }

    pub fn pintar(&mut self, s: &mut Surface, t: &Texto, canto: (f64, f64), escuro: bool) {
        let familia = if t.negrito {
            &self.negrito
        } else {
            &self.normal
        };
        if familia.is_empty() {
            return;
        }
        s.set_stroke(None);
        s.set_fill(Some(Fill {
            paint: cor_no_papel(t.cor, escuro).into(),
            ..Default::default()
        }));
        let linhas = quebrar(&t.texto, t.largura, |x| medir(familia, x) * t.tamanho);
        for (i, linha) in linhas.iter().enumerate() {
            let y = t.y - canto.1 + (i + 1) as f64 * t.tamanho * ENTRELINHA - t.tamanho * 0.35;
            let mut x = t.x - canto.0;
            for (letra, pedaco) in pedacos(familia, linha) {
                s.draw_text(
                    Point::from_xy(x as f32, y as f32),
                    letra.fonte.clone(),
                    t.tamanho as f32,
                    pedaco,
                    false,
                    TextDirection::Auto,
                );
                x += largura(letra, pedaco) * t.tamanho;
            }
        }
    }
}

/// O texto separado pela fonte que tem cada letra. O que nenhuma tem fica com a principal.
fn pedacos<'f, 'a, 't>(familia: &'f [Letra<'a>], texto: &'t str) -> Vec<(&'f Letra<'a>, &'t str)> {
    let de = |c: char, atual: usize| {
        // acento combinado, junção e variação ficam com a letra anterior
        if matches!(c, '\u{300}'..='\u{36f}' | '\u{200d}' | '\u{fe00}'..='\u{fe0f}' | '\u{1f3fb}'..='\u{1f3ff}')
        {
            return atual;
        }
        familia
            .iter()
            .position(|l| l.face.glyph_index(c).is_some())
            .unwrap_or(0)
    };
    let mut out = Vec::new();
    let (mut ini, mut atual) = (0, 0);
    for (i, c) in texto.char_indices() {
        let qual = de(c, atual);
        if qual != atual && i > ini {
            out.push((&familia[atual], &texto[ini..i]));
            ini = i;
        }
        atual = qual;
    }
    if ini < texto.len() {
        out.push((&familia[atual], &texto[ini..]));
    }
    out
}

/// Em tamanhos de letra.
fn largura(l: &Letra, texto: &str) -> f64 {
    let mut b = UnicodeBuffer::new();
    b.push_str(texto);
    b.guess_segment_properties();
    let g = rustybuzz::shape(&l.face, &[], b);
    let soma: i64 = g
        .glyph_positions()
        .iter()
        .map(|p| i64::from(p.x_advance))
        .sum();
    soma as f64 / f64::from(l.face.units_per_em())
}

fn medir(familia: &[Letra], texto: &str) -> f64 {
    pedacos(familia, texto)
        .iter()
        .map(|(l, p)| largura(l, p))
        .sum()
}

/// As linhas como o navegador as quebra: nos espaços, e dentro da palavra só se ela não couber.
fn quebrar(texto: &str, largura: f64, medir: impl Fn(&str) -> f64) -> Vec<String> {
    let cabe = |s: &str| medir(s.trim_end()) <= largura;
    let mut linhas = Vec::new();
    for paragrafo in texto.split('\n') {
        let mut linha = String::new();
        for pedaco in palavras(paragrafo) {
            if cabe(&format!("{linha}{pedaco}")) {
                linha.push_str(pedaco);
                continue;
            }
            if !linha.is_empty() {
                linhas.push(std::mem::take(&mut linha));
            }
            for c in pedaco.chars() {
                if !linha.is_empty() && !cabe(&format!("{linha}{c}")) {
                    linhas.push(std::mem::take(&mut linha));
                }
                linha.push(c);
            }
        }
        linhas.push(linha);
    }
    for l in &mut linhas {
        l.truncate(l.trim_end().len());
    }
    linhas
}

/// Cada palavra com os espaços que a seguem.
fn palavras(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut ini, mut espaco) = (0, false);
    for (i, c) in s.char_indices() {
        if espaco && !c.is_whitespace() {
            out.push(&s[ini..i]);
            ini = i;
        }
        espaco = c.is_whitespace();
    }
    if ini < s.len() {
        out.push(&s[ini..]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quebra_igual_a_interface() {
        // os mesmos casos estão em ui/src/cadernos/textos.test.ts
        let q = |s: &str, n: f64| quebrar(s, n, |x| x.chars().count() as f64);
        assert_eq!(q("uma casa azul", 8.0), ["uma casa", "azul"]);
        assert_eq!(q("a\n\nb", 8.0), ["a", "", "b"]);
        assert_eq!(q("abcdefghij kl", 4.0), ["abcd", "efgh", "ij", "kl"]);
        assert_eq!(q("", 4.0), [""]);
    }
}
