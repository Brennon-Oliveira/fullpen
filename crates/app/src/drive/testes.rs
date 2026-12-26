use super::Config;
use super::cliente::Drive;
use super::cofre::{Cofre, CofreMemoria};
use super::fake::Fake;
use super::oauth::{self, ErroLogin};
use app_core::Store;
use app_core::cadernos::{self, Papel, Tipo};
use app_core::sincronizar::{Armazem, Estado, Pacotes, Relatorio, desempacotar, sincronizar};
use std::io::{Read, Write};
use std::sync::Arc;
use std::time::Duration;

fn cfg(f: &Fake) -> Config {
    Config {
        client_id: "id-de-teste".into(),
        client_secret: None,
        auth_url: format!("{}/auth", f.url),
        token_url: format!("{}/token", f.url),
        api_url: format!("{}/drive/v3", f.url),
        upload_url: format!("{}/upload/drive/v3", f.url),
        raiz_nome: "FullPen".into(),
        espera_ms: 0,
    }
}

fn drive(f: &Fake) -> Drive {
    let cofre = Arc::new(CofreMemoria::default());
    cofre.gravar("rt-ok").unwrap();
    Drive::restaurar(cfg(f), cofre).unwrap()
}

fn lote(id: u32) -> Vec<u8> {
    let mut t = Vec::new();
    app_core::tinta::codificar_traco(
        &mut t,
        id,
        0,
        0,
        2.0,
        (0.0, 0.0),
        &[[0.0, 0.0, 1.0, 1.0, 0.0]],
    );
    let mut l = Vec::new();
    app_core::tinta::lote_gravar(&mut l, &t).unwrap();
    l
}

fn rodar(s: &Store, d: &Drive, e: &mut Estado) -> Relatorio {
    let p = Pacotes::novo(d, e.pacotes().clone());
    let (rel, falhas) = sincronizar(s, &p, e, "(conflito)", 9, &[]).unwrap();
    assert!(falhas.is_empty(), "{falhas:?}");
    e.definir_pacotes(p.cache());
    rel
}

#[test]
fn login_troca_o_codigo_e_guarda_so_o_refresh_token() {
    let f = Fake::iniciar();
    let c = cfg(&f);
    let cofre = CofreMemoria::default();
    let t = oauth::iniciar(&c).unwrap();
    assert!(t.url.contains("code_challenge_method=S256") && t.url.contains("scope="));
    assert!(t.url.contains("drive.file"));
    let redirect = t
        .url
        .split("redirect_uri=")
        .nth(1)
        .unwrap()
        .split('&')
        .next()
        .unwrap()
        .replace("%3A", ":")
        .replace("%2F", "/");
    let estado = t
        .url
        .split("state=")
        .nth(1)
        .unwrap()
        .split('&')
        .next()
        .unwrap()
        .to_string();
    let porta = redirect.rsplit(':').next().unwrap().to_string();
    let navegador = std::thread::spawn(move || {
        // um pedido sem o state certo é ignorado; o certo entrega o código
        for q in [
            "/favicon.ico",
            "/?code=roubado&state=outro",
            "/?code=codigo-ok&state=",
        ] {
            let q = if q.ends_with("state=") {
                format!("{q}{estado}")
            } else {
                q.to_string()
            };
            let mut s = std::net::TcpStream::connect(format!("127.0.0.1:{porta}")).unwrap();
            s.write_all(format!("GET {q} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
                .unwrap();
            let mut r = String::new();
            let _ = s.read_to_string(&mut r);
        }
    });
    let codigo = t.aguardar(Duration::from_secs(5)).unwrap();
    navegador.join().unwrap();
    assert_eq!(codigo, "codigo-ok");
    t.trocar(&c, &codigo, &cofre).unwrap();
    assert_eq!(cofre.ler().as_deref(), Some("rt-ok"));
}

#[test]
fn login_cancelado_por_tempo() {
    let f = Fake::iniciar();
    let t = oauth::iniciar(&cfg(&f)).unwrap();
    assert_eq!(
        t.aguardar(Duration::from_millis(200)),
        Err(ErroLogin::Cancelado)
    );
}

#[test]
fn refresh_recusado_apaga_o_cofre() {
    let f = Fake::iniciar();
    let cofre = CofreMemoria::default();
    cofre.gravar("revogado").unwrap();
    assert!(matches!(
        oauth::Sessao::restaurar(&cfg(&f), &cofre),
        Err(ErroLogin::Recusado)
    ));
    assert_eq!(cofre.ler(), None);
    assert!(matches!(
        oauth::Sessao::restaurar(&cfg(&f), &cofre),
        Err(ErroLogin::SemLogin)
    ));
}

#[test]
fn dois_aparelhos_pelo_drive_falso() {
    let f = Fake::iniciar();
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (da, db) = (drive(&f), drive(&f));
    let (mut ea, mut eb) = (Estado::default(), Estado::default());
    let c = cadernos::criar(&sa, "Aula de cálculo", Tipo::Infinita, Papel::Liso, 1).unwrap();
    cadernos::acrescentar_tinta(&sa, c.id, &lote(1)).unwrap();
    assert!(rodar(&sa, &da, &mut ea).subiu >= 2);
    assert!(rodar(&sb, &db, &mut eb).baixou >= 2);
    // um arquivo só para o caderno (mais o pastas.json), nenhuma pasta de caderno
    {
        let d = f.dados.lock().unwrap();
        let do_caderno = d
            .itens
            .values()
            .filter(|i| i.meta["appProperties"]["fullpenId"] == c.id.to_string())
            .count();
        assert_eq!(do_caderno, 1);
    }
    assert_eq!(cadernos::ler(&sb, c.id).unwrap().titulo, "Aula de cálculo");
    assert_eq!(rodar(&sa, &da, &mut ea), Relatorio::default());
    {
        // uma pasta raiz e um arquivo por caderno com o título no nome
        let d = f.dados.lock().unwrap();
        let nomes: Vec<String> = d
            .itens
            .values()
            .map(|i| i.meta["name"].as_str().unwrap().to_string())
            .collect();
        assert!(nomes.contains(&"FullPen".to_string()));
        assert!(
            nomes
                .iter()
                .any(|n| n.starts_with("Aula de cálculo [") && n.ends_with(".fullpen")),
            "{nomes:?}"
        );
    }
    // renomear aqui renomeia o arquivo no Drive
    cadernos::renomear(&sa, c.id, "Cálculo 2", 3).unwrap();
    assert_eq!(rodar(&sa, &da, &mut ea).subiu, 1);
    assert!(f.dados.lock().unwrap().itens.values().any(|i| {
        i.meta["name"]
            .as_str()
            .is_some_and(|n| n.starts_with("Cálculo 2 ["))
    }));
    assert_eq!(rodar(&sb, &db, &mut eb).baixou, 1);
    // conflito: nada se perde
    cadernos::acrescentar_tinta(&sa, c.id, &lote(2)).unwrap();
    cadernos::acrescentar_tinta(&sb, c.id, &lote(3)).unwrap();
    rodar(&sa, &da, &mut ea);
    let rel = rodar(&sb, &db, &mut eb);
    assert_eq!(rel.conflitos.len(), 1);
    rodar(&sa, &da, &mut ea);
    assert_eq!(
        cadernos::ler_tinta(&sa, c.id).unwrap(),
        cadernos::ler_tinta(&sb, c.id).unwrap()
    );
    assert_eq!(cadernos::listar(&sa).unwrap().len(), 2);
}

#[test]
fn lixeira_do_drive_chega_ao_app_e_excluir_no_app_chega_ao_drive() {
    let f = Fake::iniciar();
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (da, db) = (drive(&f), drive(&f));
    let (mut ea, mut eb) = (Estado::default(), Estado::default());
    let c = cadernos::criar(&sa, "Rascunho", Tipo::Infinita, Papel::Liso, 1).unwrap();
    rodar(&sa, &da, &mut ea);
    rodar(&sb, &db, &mut eb);
    // a pessoa manda o arquivo para a lixeira pelo Drive
    {
        let mut d = f.dados.lock().unwrap();
        for i in d
            .itens
            .values_mut()
            .filter(|i| i.meta["appProperties"]["fullpenId"] == c.id.to_string())
        {
            i.lixeira = true;
        }
    }
    let rel = rodar(&sa, &da, &mut ea);
    assert_eq!(rel.para_lixeira, vec![c.id]);
    assert!(cadernos::ler(&sa, c.id).is_err());
    // e excluir no app manda o arquivo para a lixeira do Drive
    let d2 = cadernos::criar(&sb, "Outro", Tipo::Infinita, Papel::Liso, 1).unwrap();
    rodar(&sb, &db, &mut eb);
    cadernos::excluir(&sb, d2.id, 5).unwrap();
    let rel = rodar(&sb, &db, &mut eb);
    assert_eq!(rel.excluidos_no_remoto, vec![d2.id]);
    assert!(
        f.dados
            .lock()
            .unwrap()
            .itens
            .values()
            .filter(|i| i.meta["appProperties"]["fullpenId"] == d2.id.to_string())
            .all(|i| i.lixeira)
    );
}

#[test]
fn token_vencido_renova_e_erro_passageiro_repete() {
    let f = Fake::iniciar();
    let d = drive(&f);
    d.listar().unwrap();
    f.dados.lock().unwrap().geracao += 1; // o Google invalidou o token
    d.listar().unwrap();
    assert_eq!(f.dados.lock().unwrap().tokens_pedidos, 2);
    f.dados.lock().unwrap().falhas = 2;
    d.listar().unwrap();
}

#[test]
fn caderno_grande_sobe_inteiro() {
    let f = Fake::iniciar();
    let a = tempfile::tempdir().unwrap();
    let s = Store::open(a.path());
    let d = drive(&f);
    let c = cadernos::criar(&s, "Grande", Tipo::Infinita, Papel::Liso, 1).unwrap();
    let pdf: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
    std::fs::write(cadernos::pasta(&s, c.id).join("documento.pdf"), &pdf).unwrap();
    rodar(&s, &d, &mut Estado::default());
    let pacote = f
        .dados
        .lock()
        .unwrap()
        .itens
        .values()
        .find(|i| i.meta["appProperties"]["fullpenId"] == c.id.to_string())
        .map(|i| i.conteudo.clone())
        .unwrap();
    let partes = desempacotar(&pacote).unwrap();
    assert_eq!(partes["documento.pdf"], pdf);
}

#[test]
fn servico_percorre_os_estados() {
    use super::servico::{Servico, Status, definir_ligada};
    let f = Fake::iniciar();
    let c = cfg(&f);
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path());
    let cofre = Arc::new(CofreMemoria::default());
    let sv = Servico::novo(cofre.clone());
    assert_eq!(sv.repouso(&store, None), Status::Indisponivel);
    assert_eq!(sv.repouso(&store, Some(&c)), Status::Desligada);
    assert_eq!(sv.rodar(&store, Some(&c), 5, &[]).0, Status::Desligada);
    definir_ligada(&store, true).unwrap();
    assert_eq!(sv.rodar(&store, Some(&c), 5, &[]).0, Status::SemLogin);
    cofre.gravar("rt-ok").unwrap();
    cadernos::criar(&store, "Inventado", Tipo::Infinita, Papel::Liso, 1).unwrap();
    let (st, mudou) = sv.rodar(&store, Some(&c), 7, &[]);
    assert_eq!(st, Status::Ocioso { ultima: Some(7) });
    assert!(mudou.subiu >= 1);
    // token revogado: pede login de novo e esquece o guardado
    cofre.gravar("revogado").unwrap();
    assert_eq!(sv.rodar(&store, Some(&c), 8, &[]).0, Status::SemLogin);
    assert_eq!(cofre.ler(), None);
    // sem rede
    cofre.gravar("rt-ok").unwrap();
    let mut fora = cfg(&f);
    fora.token_url = "http://127.0.0.1:1/token".into();
    assert_eq!(
        sv.rodar(&store, Some(&fora), 9, &[]).0,
        Status::Erro {
            codigo: "rede".into()
        }
    );
    definir_ligada(&store, false).unwrap();
    assert_eq!(sv.rodar(&store, Some(&c), 10, &[]).0, Status::Desligada);
}

fn pasta_no_drive(f: &Fake, chave: &str, valor: &str) -> Option<(String, serde_json::Value)> {
    let d = f.dados.lock().unwrap();
    d.itens
        .values()
        .find(|i| {
            (i.meta["mimeType"] == "application/vnd.google-apps.folder") == (chave != "fullpenId")
                && i.meta["appProperties"][chave] == valor
                && !i.lixeira
        })
        .map(|i| (i.id.clone(), i.meta.clone()))
}

#[test]
fn pastas_e_nomes_viram_pastas_do_drive_e_mudancas_de_la_voltam() {
    use app_core::pastas;
    let f = Fake::iniciar();
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (da, db) = (drive(&f), drive(&f));
    let (mut ea, mut eb) = (Estado::default(), Estado::default());
    let c = cadernos::criar(&sa, "Física", Tipo::Infinita, Papel::Liso, 1).unwrap();
    let escola = pastas::criar(&sa, "Escola", None).unwrap().itens[0].id;
    let mat = pastas::criar(&sa, "Matérias", Some(escola)).unwrap();
    let mat = mat.itens.iter().find(|p| p.nome == "Matérias").unwrap().id;
    pastas::guardar(&sa, c.id, Some(mat)).unwrap();
    for _ in 0..2 {
        rodar(&sa, &da, &mut ea);
        rodar(&sb, &db, &mut eb);
    }
    // no Drive: Escola na raiz, Matérias dentro dela, e o caderno dentro de Matérias
    let (id_escola, m_escola) = pasta_no_drive(&f, "fullpenPasta", &escola.to_string()).unwrap();
    let (id_mat, m_mat) = pasta_no_drive(&f, "fullpenPasta", &mat.to_string()).unwrap();
    let (id_cad, m_cad) = pasta_no_drive(&f, "fullpenId", &c.id.to_string()).unwrap();
    assert_eq!(m_escola["name"], "Escola");
    assert_ne!(m_escola["parents"][0], m_mat["parents"][0]);
    assert_eq!(m_mat["parents"][0], id_escola);
    assert_eq!(m_cad["parents"][0], id_mat);
    assert!(m_cad["name"].as_str().unwrap().starts_with("Física ["));
    // o outro aparelho recebeu a árvore
    assert_eq!(pastas::ler(&sb).unwrap().onde.get(&c.id), Some(&mat));

    // a pessoa renomeia o caderno e move a pasta pelo Drive
    {
        let mut d = f.dados.lock().unwrap();
        let sufixo = m_cad["name"]
            .as_str()
            .unwrap()
            .split_once(" [")
            .unwrap()
            .1
            .to_string();
        d.itens.get_mut(&id_cad).unwrap().meta["name"] =
            serde_json::json!(format!("Mecânica [{sufixo}"));
        let raiz = d
            .itens
            .values()
            .find(|i| i.meta["appProperties"]["fullpenRaiz"] == "1")
            .unwrap()
            .id
            .clone();
        d.itens.get_mut(&id_mat).unwrap().meta["parents"] = serde_json::json!([raiz]);
    }
    for _ in 0..2 {
        rodar(&sa, &da, &mut ea);
        rodar(&sb, &db, &mut eb);
    }
    for s in [&sa, &sb] {
        assert_eq!(cadernos::ler(s, c.id).unwrap().titulo, "Mecânica");
        let p = pastas::ler(s).unwrap();
        assert_eq!(p.itens.iter().find(|x| x.id == mat).unwrap().mae, None);
    }

    // e o que se faz no app vai para o Drive: renomear e mover o caderno de pasta
    cadernos::renomear(&sa, c.id, "Mecânica clássica", 7).unwrap();
    pastas::guardar(&sa, c.id, Some(escola)).unwrap();
    rodar(&sa, &da, &mut ea);
    let (_, m_cad) = pasta_no_drive(&f, "fullpenId", &c.id.to_string()).unwrap();
    assert!(
        m_cad["name"]
            .as_str()
            .unwrap()
            .starts_with("Mecânica clássica [")
    );
    assert_eq!(m_cad["parents"][0], id_escola);
    // excluir a pasta no app a manda para a lixeira do Drive
    pastas::guardar(&sa, c.id, None).unwrap();
    pastas::excluir(&sa, escola).unwrap();
    rodar(&sa, &da, &mut ea);
    assert!(pasta_no_drive(&f, "fullpenPasta", &escola.to_string()).is_none());
    assert!(pasta_no_drive(&f, "fullpenId", &c.id.to_string()).is_some());
}

#[test]
fn caderno_no_formato_antigo_vira_arquivo_unico_sem_perder_nada() {
    let f = Fake::iniciar();
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (da, db) = (drive(&f), drive(&f));
    let (mut ea, mut eb) = (Estado::default(), Estado::default());
    // um aparelho sobe um caderno; depois o Drive é refeito no formato antigo (pasta com arquivos)
    let c = cadernos::criar(&sa, "Curso inventado", Tipo::Infinita, Papel::Liso, 1).unwrap();
    cadernos::acrescentar_tinta(&sa, c.id, &lote(1)).unwrap();
    rodar(&sa, &da, &mut ea);
    {
        let mut d = f.dados.lock().unwrap();
        let (arq_id, raiz) = {
            let i = d
                .itens
                .values()
                .find(|i| i.meta["appProperties"]["fullpenId"] == c.id.to_string())
                .unwrap();
            (i.id.clone(), i.meta["parents"][0].clone())
        };
        let nome = d.itens[&arq_id].meta["name"]
            .as_str()
            .unwrap()
            .replace(".fullpen", "");
        let partes = desempacotar(&d.itens[&arq_id].conteudo).unwrap();
        d.itens.remove(&arq_id);
        d.proximo += 1;
        let pasta = format!("f{}", d.proximo);
        d.itens.insert(
            pasta.clone(),
            super::fake::Item {
                id: pasta.clone(),
                meta: serde_json::json!({
                    "name": nome, "mimeType": "application/vnd.google-apps.folder",
                    "parents": [raiz], "appProperties": {"fullpenId": c.id.to_string()}
                }),
                conteudo: vec![],
                lixeira: false,
            },
        );
        for (n, bytes) in partes {
            d.proximo += 1;
            let id = format!("f{}", d.proximo);
            d.itens.insert(
                id.clone(),
                super::fake::Item {
                    id,
                    meta: serde_json::json!({
                        "name": n, "parents": [pasta],
                        "appProperties": {"fullpenId": c.id.to_string()}
                    }),
                    conteudo: bytes,
                    lixeira: false,
                },
            );
        }
    }
    // quem chega agora recebe o caderno inteiro, e o Drive passa a ter um arquivo só
    let r = rodar(&sb, &db, &mut eb);
    assert!(r.baixou >= 2, "{r:?}");
    assert_eq!(cadernos::ler(&sb, c.id).unwrap().titulo, "Curso inventado");
    assert_eq!(
        cadernos::ler_tinta(&sa, c.id).unwrap(),
        cadernos::ler_tinta(&sb, c.id).unwrap()
    );
    let d = f.dados.lock().unwrap();
    let vivos: Vec<_> = d
        .itens
        .values()
        .filter(|i| i.meta["appProperties"]["fullpenId"] == c.id.to_string() && !i.lixeira)
        .filter(|i| i.meta["mimeType"] != "application/vnd.google-apps.folder")
        .filter(|i| i.meta["parents"][0] == "f1")
        .collect();
    assert_eq!(
        vivos.len(),
        1,
        "{:?}",
        vivos.iter().map(|i| &i.meta).collect::<Vec<_>>()
    );
    assert!(
        vivos[0].meta["name"]
            .as_str()
            .unwrap()
            .ends_with(".fullpen")
    );
    // a pasta antiga ficou na lixeira do Drive, não apagada
    assert!(d.itens.values().any(
        |i| i.meta["mimeType"] == "application/vnd.google-apps.folder"
            && i.meta["appProperties"]["fullpenId"] == c.id.to_string()
            && i.lixeira
    ));
}
