use super::*;
use crate::cadernos::{Tipo, criar, criar_com_pdf};
use crate::tinta::{codificar_traco, lote_gravar};

fn store() -> (tempfile::TempDir, Store) {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path());
    (d, s)
}

/// Retas de 10 por 20 nos cantos dados.
fn escrever_tinta(s: &Store, id: Uuid, cantos: &[(f64, f64)]) {
    let mut tracos = Vec::new();
    for (i, c) in cantos.iter().enumerate() {
        let pontos = [[0.0, 0.0, 1.0, 1.0, 0.0], [10.0, 20.0, 1.0, 1.0, 9.0]];
        let caneta = (i % 4) as u8;
        codificar_traco(
            &mut tracos,
            i as u32 + 1,
            caneta,
            0x3b_5bdb,
            2.0,
            *c,
            &pontos,
        );
    }
    let mut lote = Vec::new();
    lote_gravar(&mut lote, &tracos).unwrap();
    cadernos::acrescentar_tinta(s, id, &lote).unwrap();
}

fn exportar(s: &Store, id: Uuid, o: Opcoes) -> Exportado {
    let m = reunir(s, id).unwrap();
    escrever(&m, o, "Aula", &Fontes::default(), &|_, _| None).unwrap()
}

/// Largura e altura das páginas, em unidades do mundo.
fn paginas(pdf: &[u8]) -> Vec<(i64, i64)> {
    let lido = Pdf::new(Arc::new(pdf.to_vec())).unwrap();
    let em = |v: f32| (f64::from(v) / PONTOS).round() as i64;
    lido.pages()
        .iter()
        .map(|p| p.render_dimensions())
        .map(|(w, h)| (em(w), em(h)))
        .collect()
}

#[test]
fn folhas_saem_do_tamanho_delas_sem_as_vazias_do_fim() {
    let (_d, s) = store();
    let c = criar(&s, "", Tipo::Folhas, Papel::Pautado, 5).unwrap();
    let folha = Pagina::em_branco(794.0, 1123.0);
    cadernos::definir_folhas(&s, c.id, vec![folha; 4], 5).unwrap();
    // na primeira, na terceira e ao lado da primeira
    escrever_tinta(&s, c.id, &[(0.0, 10.0), (0.0, 2400.0), (900.0, 10.0)]);
    let e = exportar(&s, c.id, Opcoes::default());
    assert_eq!((e.paginas, e.fora), (3, 1));
    assert_eq!(paginas(&e.pdf), [(794, 1123); 3]);
    let uma = Opcoes {
        folha: Some(3),
        ..Default::default()
    };
    assert_eq!(exportar(&s, c.id, uma).paginas, 1);
    let m = reunir(&s, c.id).unwrap();
    let alem = Opcoes {
        folha: Some(9),
        ..Default::default()
    };
    assert!(escrever(&m, alem, "", &Fontes::default(), &|_, _| None).is_err());
}

#[test]
fn a_rolagem_e_cortada_entre_as_linhas_ou_sai_inteira() {
    let (_d, s) = store();
    let c = criar(&s, "", Tipo::Rolagem, Papel::Pontilhado, 5).unwrap();
    // a segunda atravessa o fim da primeira página
    escrever_tinta(&s, c.id, &[(0.0, 500.0), (0.0, 1110.0), (0.0, 1500.0)]);
    let m = reunir(&s, c.id).unwrap();
    let q = m.quadros(Opcoes::default());
    assert_eq!(q.len(), 2);
    assert_eq!((q[0].fim, q[1].caixa[1]), (1109.0, 1109.0));
    let inteira = Opcoes {
        inteira: true,
        ..Default::default()
    };
    let e = exportar(&s, c.id, inteira);
    assert_eq!(paginas(&e.pdf), [(794, 1553)]);
}

#[test]
fn um_desenho_maior_que_o_vao_e_cortado_no_fim_da_pagina() {
    assert_eq!(cortar(&[[0.0, 3000.0]], 0.0, 1000.0), 1000.0);
    assert_eq!(
        cortar(&[[900.0, 1100.0], [850.0, 920.0]], 0.0, 1000.0),
        850.0
    );
    assert_eq!(cortar(&[[0.0, 1000.0]], 0.0, 1000.0), 1000.0);
}

#[test]
fn a_tela_infinita_vira_uma_pagina_em_volta_da_escrita() {
    let (_d, s) = store();
    let c = criar(&s, "", Tipo::Infinita, Papel::Quadriculado, 5).unwrap();
    assert_eq!(
        paginas(&exportar(&s, c.id, Opcoes::default()).pdf),
        [(794, 1123)]
    );
    escrever_tinta(&s, c.id, &[(-1000.0, -500.0), (990.0, 480.0)]);
    let e = exportar(&s, c.id, Opcoes::default());
    assert_eq!((paginas(&e.pdf), e.fora), (vec![(2066, 1066)], 0));
    // passando do limite do formato, a página encolhe em vez de falhar
    escrever_tinta(&s, c.id, &[(-1000.0, -500.0), (90_000.0, 480.0)]);
    assert!(paginas(&exportar(&s, c.id, Opcoes::default()).pdf)[0].0 <= 19_200);
}

#[test]
fn a_pagina_do_pdf_original_vai_embutida() {
    let (_d, s) = store();
    // o que o próprio módulo escreve serve de PDF de origem, com uma marca reconhecível
    let origem = criar(&s, "", Tipo::Folhas, Papel::Liso, 5).unwrap();
    escrever_tinta(&s, origem.id, &[(0.0, 10.0)]);
    let pdf = exportar(&s, origem.id, Opcoes::default()).pdf;
    let c = criar_com_pdf(&s, "", pdf, vec![Pagina::nova(794.0, 1123.0)], 5).unwrap();
    let e = exportar(&s, c.id, Opcoes::default());
    assert_eq!(paginas(&e.pdf), [(794, 1123)]);
    assert!(e.pdf.windows(5).any(|w| w == b"/Form"));

    // ilegível para quem embute: a página vem desenhada, e sem isso há erro em vez de folha branca
    let ruim = criar_com_pdf(&s, "", b"nada".to_vec(), vec![Pagina::nova(10.0, 10.0)], 5).unwrap();
    let m = reunir(&s, ruim.id).unwrap();
    assert!(escrever(&m, Opcoes::default(), "", &Fontes::default(), &|_, _| None).is_err());
}

#[test]
fn a_tinta_escura_clareia_no_papel_escuro() {
    // os mesmos números estão em ui/src/cadernos/ferramentas.test.ts
    let c = cor_no_papel(0x1b_1f27, true);
    assert_eq!((c.red(), c.green(), c.blue()), (225, 225, 227));
    let c = cor_no_papel(0x1b_1f27, false);
    assert_eq!((c.red(), c.green(), c.blue()), (0x1b, 0x1f, 0x27));
}
