use super::pacote::{Armazem, Pacotes, desempacotar};
use super::*;
use crate::cadernos::{Papel, Tipo};
use crate::pastas;
use std::cell::RefCell;

#[derive(Default)]
struct Memoria(
    RefCell<BTreeMap<Uuid, BTreeMap<String, Vec<u8>>>>,
    RefCell<Estrutura>,
);

impl Remoto for Memoria {
    fn listar(&self) -> Result<BTreeMap<Uuid, BTreeMap<String, String>>> {
        Ok(self
            .0
            .borrow()
            .iter()
            .map(|(i, f)| (*i, f.iter().map(|(n, b)| (n.clone(), hash(b))).collect()))
            .collect())
    }
    fn ler(&self, id: Uuid, nome: &str) -> Result<Vec<u8>> {
        self.0
            .borrow()
            .get(&id)
            .and_then(|f| f.get(nome))
            .cloned()
            .ok_or_else(|| Error::NotFound(nome.into()))
    }
    fn gravar(&self, id: Uuid, nome: &str, bytes: &[u8]) -> Result<String> {
        // como o Drive: a pasta do caderno nasce com o título que ele tinha ao subir
        if id != ID_PASTAS && nome == "caderno.json" {
            let titulo = serde_json::from_slice::<serde_json::Value>(bytes)
                .ok()
                .and_then(|v| v["titulo"].as_str().map(str::to_string))
                .unwrap_or_default();
            self.1.borrow_mut().cadernos.entry(id).or_insert(Item {
                nome: nome_seguro(&titulo),
                mae: None,
            });
        }
        self.0
            .borrow_mut()
            .entry(id)
            .or_default()
            .insert(nome.into(), bytes.to_vec());
        Ok(hash(bytes))
    }
    fn estrutura(&self) -> Result<Estrutura> {
        let mut e = self.1.borrow().clone();
        let tem = self.0.borrow();
        e.cadernos.retain(|i, _| tem.contains_key(i));
        Ok(e)
    }
    fn aplicar(&self, mudancas: &[Mudanca]) -> Result<()> {
        let mut e = self.1.borrow_mut();
        for m in mudancas {
            match m {
                Mudanca::CriarPasta { id, nome, mae } => {
                    e.pastas.insert(
                        *id,
                        Item {
                            nome: nome.clone(),
                            mae: *mae,
                        },
                    );
                }
                Mudanca::RenomearPasta { id, nome } => {
                    e.pastas.get_mut(id).unwrap().nome = nome.clone();
                }
                Mudanca::MoverPasta { id, mae } => e.pastas.get_mut(id).unwrap().mae = *mae,
                Mudanca::MoverCaderno { id, pasta } => e.cadernos.get_mut(id).unwrap().mae = *pasta,
                Mudanca::RenomearCaderno { id, titulo } => {
                    e.cadernos.get_mut(id).unwrap().nome = titulo.clone()
                }
                Mudanca::ExcluirPasta { id } => {
                    let mae = e.pastas.remove(id).and_then(|p| p.mae);
                    for p in e.pastas.values_mut().filter(|p| p.mae == Some(*id)) {
                        p.mae = mae;
                    }
                    for c in e.cadernos.values_mut().filter(|c| c.mae == Some(*id)) {
                        c.mae = mae;
                    }
                }
            }
        }
        Ok(())
    }
    fn excluir(&self, id: Uuid) -> Result<()> {
        self.0.borrow_mut().remove(&id);
        Ok(())
    }
}

fn lote(id: u32) -> Vec<u8> {
    let mut l = Vec::new();
    let mut t = Vec::new();
    crate::tinta::codificar_traco(
        &mut t,
        id,
        0,
        0,
        2.0,
        (0.0, 0.0),
        &[[0.0, 0.0, 1.0, 1.0, 0.0]],
    );
    crate::tinta::lote_gravar(&mut l, &t).unwrap();
    l
}

fn caderno(s: &Store, titulo: &str) -> Uuid {
    let c = cadernos::criar(s, titulo, Tipo::Infinita, Papel::Liso, 1).unwrap();
    cadernos::acrescentar_tinta(s, c.id, &lote(1)).unwrap();
    c.id
}

fn rodar(s: &Store, r: &Memoria, e: &mut Estado) -> Relatorio {
    let (rel, falhas) = sincronizar(s, r, e, "(conflito)", 9, &[]).unwrap();
    assert!(falhas.is_empty(), "{falhas:?}");
    rel
}

#[test]
fn caderno_novo_sobe_e_aparece_no_outro_aparelho() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Aula de cálculo");
    assert!(rodar(&sa, &r, &mut ea).subiu >= 2);
    let rel = rodar(&sb, &r, &mut eb);
    assert!(rel.baixou >= 2);
    assert_eq!(cadernos::ler(&sb, id).unwrap().titulo, "Aula de cálculo");
    assert_eq!(
        cadernos::ler_tinta(&sa, id).unwrap(),
        cadernos::ler_tinta(&sb, id).unwrap()
    );
    // nada mudou: nada se move
    assert_eq!(rodar(&sa, &r, &mut ea), Relatorio::default());
    assert_eq!(rodar(&sb, &r, &mut eb), Relatorio::default());
}

#[test]
fn mudanca_de_um_lado_so_vai_para_o_outro() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Receitas");
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    cadernos::acrescentar_tinta(&sb, id, &lote(2)).unwrap();
    assert_eq!(rodar(&sb, &r, &mut eb).subiu, 1);
    assert_eq!(rodar(&sa, &r, &mut ea).baixou, 1);
    assert_eq!(
        cadernos::ler_tinta(&sa, id).unwrap(),
        cadernos::ler_tinta(&sb, id).unwrap()
    );
}

#[test]
fn conflito_nao_perde_nada() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Diário");
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    cadernos::acrescentar_tinta(&sa, id, &lote(2)).unwrap();
    cadernos::acrescentar_tinta(&sb, id, &lote(3)).unwrap();
    rodar(&sa, &r, &mut ea); // a sobe primeiro
    let rel = rodar(&sb, &r, &mut eb); // b muda dos dois lados
    assert_eq!(rel.conflitos.len(), 1);
    let (orig, copia) = rel.conflitos[0];
    assert_eq!(orig, id);
    // b guarda o seu no original e a versão de a numa cópia, e a cópia já subiu
    assert_eq!(
        cadernos::ler(&sb, copia).unwrap().titulo,
        "Diário (conflito)"
    );
    assert_ne!(
        cadernos::ler_tinta(&sb, id).unwrap(),
        cadernos::ler_tinta(&sb, copia).unwrap()
    );
    assert!(r.listar().unwrap().contains_key(&copia));
    // a recebe os dois
    rodar(&sa, &r, &mut ea);
    assert_eq!(
        cadernos::ler_tinta(&sa, id).unwrap(),
        cadernos::ler_tinta(&sb, id).unwrap()
    );
    assert!(cadernos::ler(&sa, copia).is_ok());
}

#[test]
fn estado_perdido_nao_sobrescreve_nem_duplica_o_que_e_igual() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let (r, mut e) = (Memoria::default(), Estado::default());
    caderno(&sa, "Igual");
    rodar(&sa, &r, &mut e);
    let rel = rodar(&sa, &r, &mut Estado::default());
    assert_eq!(rel, Relatorio::default());
}

#[test]
fn caderno_de_versao_mais_nova_nao_e_tocado() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let r = Memoria::default();
    let id = Uuid::new_v4();
    let json = format!(r#"{{"version":99,"id":"{id}","titulo":"x","criadoEm":1,"alteradoEm":1}}"#);
    r.gravar(id, "caderno.json", json.as_bytes()).unwrap();
    let rel = rodar(&sa, &r, &mut Estado::default());
    assert_eq!(rel.versao_nova, vec![id]);
    assert!(cadernos::ler(&sa, id).is_err());
}

#[test]
fn tinta_invalida_do_remoto_e_recusada() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let r = Memoria::default();
    let c = {
        let b = tempfile::tempdir().unwrap();
        let sb = Store::open(b.path());
        let id = caderno(&sb, "X");
        let json = std::fs::read(cadernos::pasta(&sb, id).join("caderno.json")).unwrap();
        r.gravar(id, "caderno.json", &json).unwrap();
        id
    };
    r.gravar(c, "tinta", b"lixo").unwrap();
    let (rel, falhas) = sincronizar(&sa, &r, &mut Estado::default(), "", 1, &[]).unwrap();
    assert_eq!(falhas.len(), 1);
    assert_eq!(rel.baixou, 0);
    assert!(cadernos::ler(&sa, c).is_err());
}

#[test]
fn hash_distingue_diarios_de_mesmo_tamanho() {
    // o crc32 de um diário termina sempre igual (cada registro leva o próprio crc)
    assert_ne!(
        hash(&[crate::tinta::MAGICO.as_slice(), &lote(2)].concat()),
        hash(&[crate::tinta::MAGICO.as_slice(), &lote(3)].concat())
    );
}

#[test]
fn excluir_num_aparelho_manda_para_a_lixeira_do_outro() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Rascunho");
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    cadernos::excluir(&sa, id, 5).unwrap();
    let rel = rodar(&sa, &r, &mut ea);
    assert_eq!(rel.excluidos_no_remoto, vec![id]);
    assert!(!r.listar().unwrap().contains_key(&id));
    let rel = rodar(&sb, &r, &mut eb);
    assert_eq!(rel.para_lixeira, vec![id]);
    assert!(cadernos::ler(&sb, id).is_err());
    // foi para a lixeira daqui: dá para restaurar
    assert!(cadernos::restaurar(&sb, id).is_ok());
}

#[test]
fn exclusao_no_remoto_nao_apaga_o_que_mudou_aqui() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Importante");
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    cadernos::excluir(&sa, id, 5).unwrap();
    rodar(&sa, &r, &mut ea);
    cadernos::acrescentar_tinta(&sb, id, &lote(7)).unwrap();
    let rel = rodar(&sb, &r, &mut eb);
    assert!(rel.para_lixeira.is_empty());
    assert!(r.listar().unwrap().contains_key(&id), "voltou ao remoto");
    assert!(cadernos::ler(&sb, id).is_ok());
}

#[test]
fn exclusao_aqui_nao_vale_se_o_outro_lado_mudou() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Importante");
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    cadernos::acrescentar_tinta(&sb, id, &lote(7)).unwrap();
    rodar(&sb, &r, &mut eb);
    cadernos::excluir(&sa, id, 5).unwrap();
    let rel = rodar(&sa, &r, &mut ea);
    assert!(rel.excluidos_no_remoto.is_empty());
    assert!(cadernos::ler(&sa, id).is_ok(), "o caderno volta");
}

#[test]
fn pastas_se_juntam_sem_perder_nenhuma() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    pastas::criar(&sa, "Faculdade", None).unwrap();
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    assert_eq!(pastas::ler(&sb).unwrap().itens.len(), 1);
    pastas::criar(&sa, "Casa", None).unwrap();
    pastas::criar(&sb, "Trabalho", None).unwrap();
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    rodar(&sa, &r, &mut ea);
    let nomes = |s: &Store| {
        let mut n: Vec<String> = pastas::ler(s)
            .unwrap()
            .itens
            .into_iter()
            .map(|p| p.nome)
            .collect();
        n.sort();
        n
    };
    assert_eq!(nomes(&sa), vec!["Casa", "Faculdade", "Trabalho"]);
    assert_eq!(nomes(&sa), nomes(&sb));
}

#[test]
fn caderno_aberto_nao_recebe_mudanca_do_remoto_mas_envia_a_sua() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Aberto");
    rodar(&sa, &r, &mut ea);
    rodar(&sb, &r, &mut eb);
    cadernos::acrescentar_tinta(&sa, id, &lote(2)).unwrap();
    rodar(&sa, &r, &mut ea);
    let antes = cadernos::ler_tinta(&sb, id).unwrap();
    let (rel, _) = sincronizar(&sb, &r, &mut eb, "", 9, &[id]).unwrap();
    assert_eq!(rel.adiados, vec![id]);
    assert_eq!(cadernos::ler_tinta(&sb, id).unwrap(), antes);
    // fechado, chega
    rodar(&sb, &r, &mut eb);
    assert_eq!(
        cadernos::ler_tinta(&sb, id).unwrap(),
        cadernos::ler_tinta(&sa, id).unwrap()
    );
}

fn rodar_dois(sa: &Store, sb: &Store, r: &Memoria, ea: &mut Estado, eb: &mut Estado) {
    for _ in 0..2 {
        rodar(sa, r, ea);
        rodar(sb, r, eb);
    }
}

#[test]
fn renomear_no_drive_muda_o_titulo_no_app() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Rascunho");
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    r.1.borrow_mut().cadernos.get_mut(&id).unwrap().nome = "Aula 1".into();
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    assert_eq!(cadernos::ler(&sa, id).unwrap().titulo, "Aula 1");
    assert_eq!(cadernos::ler(&sb, id).unwrap().titulo, "Aula 1");
    assert_eq!(r.1.borrow().cadernos[&id].nome, "Aula 1");
}

#[test]
fn renomear_no_app_muda_o_nome_no_drive() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let (r, mut ea) = (Memoria::default(), Estado::default());
    let id = caderno(&sa, "Rascunho");
    rodar(&sa, &r, &mut ea);
    cadernos::renomear(&sa, id, "Cálculo: prova 1/2", 5).unwrap();
    rodar(&sa, &r, &mut ea);
    assert_eq!(r.1.borrow().cadernos[&id].nome, "Cálculo  prova 1 2");
    // o título guardado continua o que a pessoa escreveu
    assert_eq!(cadernos::ler(&sa, id).unwrap().titulo, "Cálculo: prova 1/2");
    rodar(&sa, &r, &mut ea);
    assert_eq!(cadernos::ler(&sa, id).unwrap().titulo, "Cálculo: prova 1/2");
}

#[test]
fn pasta_do_app_vira_pasta_no_drive_e_o_caderno_entra_nela() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Física");
    let aulas = pastas::criar(&sa, "Aulas", None).unwrap();
    let aulas = aulas.itens[0].id;
    let sub = pastas::criar(&sa, "2027", Some(aulas)).unwrap();
    let sub = sub.itens.iter().find(|p| p.nome == "2027").unwrap().id;
    pastas::guardar(&sa, id, Some(sub)).unwrap();
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    let e = r.1.borrow().clone();
    assert_eq!(
        e.pastas[&aulas],
        Item {
            nome: "Aulas".into(),
            mae: None
        }
    );
    assert_eq!(
        e.pastas[&sub],
        Item {
            nome: "2027".into(),
            mae: Some(aulas)
        }
    );
    assert_eq!(e.cadernos[&id].mae, Some(sub));
    // o outro aparelho recebe a árvore inteira
    assert_eq!(pastas::ler(&sb).unwrap().onde.get(&id), Some(&sub));
}

#[test]
fn mover_no_drive_move_no_app() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Física");
    let p1 = pastas::criar(&sa, "Escola", None).unwrap().itens[0].id;
    let p2 = pastas::criar(&sa, "Casa", None).unwrap();
    let p2 = p2.itens.iter().find(|p| p.nome == "Casa").unwrap().id;
    pastas::guardar(&sa, id, Some(p1)).unwrap();
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    // a pessoa arrasta o caderno e a pasta no Drive
    r.1.borrow_mut().cadernos.get_mut(&id).unwrap().mae = Some(p2);
    r.1.borrow_mut().pastas.get_mut(&p2).unwrap().mae = Some(p1);
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    for s in [&sa, &sb] {
        let p = pastas::ler(s).unwrap();
        assert_eq!(p.onde.get(&id), Some(&p2));
        assert_eq!(p.itens.iter().find(|x| x.id == p2).unwrap().mae, Some(p1));
    }
}

#[test]
fn pasta_renomeada_e_excluida_no_drive() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Memoria::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Física");
    let p1 = pastas::criar(&sa, "Escola", None).unwrap().itens[0].id;
    pastas::guardar(&sa, id, Some(p1)).unwrap();
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    r.1.borrow_mut().pastas.get_mut(&p1).unwrap().nome = "Faculdade".into();
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    assert_eq!(pastas::ler(&sb).unwrap().itens[0].nome, "Faculdade");
    // some do Drive (lixeira de lá): a pasta sai daqui e o caderno volta para a raiz
    r.1.borrow_mut().pastas.remove(&p1);
    r.1.borrow_mut().cadernos.get_mut(&id).unwrap().mae = None;
    rodar_dois(&sa, &sb, &r, &mut ea, &mut eb);
    for s in [&sa, &sb] {
        let p = pastas::ler(s).unwrap();
        assert!(p.itens.is_empty());
        assert!(!p.onde.contains_key(&id));
    }
}

#[test]
fn pasta_excluida_no_app_some_do_drive() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let (r, mut ea) = (Memoria::default(), Estado::default());
    let id = caderno(&sa, "Física");
    let p1 = pastas::criar(&sa, "Escola", None).unwrap().itens[0].id;
    pastas::guardar(&sa, id, Some(p1)).unwrap();
    rodar(&sa, &r, &mut ea);
    pastas::excluir(&sa, p1).unwrap();
    rodar(&sa, &r, &mut ea);
    assert!(r.1.borrow().pastas.is_empty());
    assert_eq!(r.1.borrow().cadernos[&id].mae, None);
}

#[test]
fn mudou_nos_dois_lados_vale_o_do_app() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let (r, mut ea) = (Memoria::default(), Estado::default());
    let id = caderno(&sa, "Rascunho");
    rodar(&sa, &r, &mut ea);
    cadernos::renomear(&sa, id, "Do app", 5).unwrap();
    r.1.borrow_mut().cadernos.get_mut(&id).unwrap().nome = "Do Drive".into();
    rodar(&sa, &r, &mut ea);
    assert_eq!(cadernos::ler(&sa, id).unwrap().titulo, "Do app");
    assert_eq!(r.1.borrow().cadernos[&id].nome, "Do app");
}

#[derive(Default)]
struct Blobs {
    arq: RefCell<BTreeMap<Uuid, Vec<u8>>>,
    estr: RefCell<Estrutura>,
    leituras: RefCell<usize>,
    gravacoes: RefCell<usize>,
}

impl Armazem for Blobs {
    fn listar(&self) -> Result<BTreeMap<Uuid, String>> {
        Ok(self
            .arq
            .borrow()
            .iter()
            .map(|(i, b)| (*i, hash(b)))
            .collect())
    }
    fn ler(&self, id: Uuid) -> Result<Vec<u8>> {
        *self.leituras.borrow_mut() += 1;
        self.arq
            .borrow()
            .get(&id)
            .cloned()
            .ok_or_else(|| Error::NotFound("x".into()))
    }
    fn gravar(&self, id: Uuid, bytes: &[u8]) -> Result<String> {
        *self.gravacoes.borrow_mut() += 1;
        self.arq.borrow_mut().insert(id, bytes.to_vec());
        Ok(hash(bytes))
    }
    fn excluir(&self, id: Uuid) -> Result<()> {
        self.arq.borrow_mut().remove(&id);
        Ok(())
    }
    fn estrutura(&self) -> Result<Estrutura> {
        let mut e = self.estr.borrow().clone();
        let tem = self.arq.borrow();
        e.cadernos.retain(|i, _| tem.contains_key(i));
        Ok(e)
    }
    fn aplicar(&self, _: &[Mudanca]) -> Result<()> {
        Ok(())
    }
}

fn rodar_p(s: &Store, a: &Blobs, e: &mut Estado) -> Relatorio {
    let p = Pacotes::novo(a, e.pacotes().clone());
    let (rel, falhas) = sincronizar(s, &p, e, "(conflito)", 9, &[]).unwrap();
    assert!(falhas.is_empty(), "{falhas:?}");
    e.definir_pacotes(p.cache());
    e.gravar(s).unwrap();
    rel
}

#[test]
fn caderno_vira_um_arquivo_so_que_abre_como_zip() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Blobs::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Aula de física");
    rodar_p(&sa, &r, &mut ea);
    // um arquivo por caderno, uma gravação, e é um ZIP com as partes
    assert_eq!(r.arq.borrow().len(), 1);
    assert_eq!(*r.gravacoes.borrow(), 1);
    let partes = desempacotar(&r.arq.borrow()[&id]).unwrap();
    assert!(partes.contains_key("caderno.json") && partes.contains_key("tinta"));
    rodar_p(&sb, &r, &mut eb);
    assert_eq!(cadernos::ler(&sb, id).unwrap().titulo, "Aula de física");
    assert_eq!(
        cadernos::ler_tinta(&sa, id).unwrap(),
        cadernos::ler_tinta(&sb, id).unwrap()
    );
}

#[test]
fn nada_mudou_nao_baixa_nem_sobe_de_novo() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Blobs::default(), Estado::default(), Estado::default());
    caderno(&sa, "Aula");
    rodar_p(&sa, &r, &mut ea);
    rodar_p(&sb, &r, &mut eb);
    let (l, g) = (*r.leituras.borrow(), *r.gravacoes.borrow());
    assert_eq!(rodar_p(&sa, &r, &mut ea), Relatorio::default());
    assert_eq!(rodar_p(&sb, &r, &mut eb), Relatorio::default());
    assert_eq!((*r.leituras.borrow(), *r.gravacoes.borrow()), (l, g));
}

#[test]
fn partes_diferentes_nos_dois_aparelhos_nao_dao_conflito() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (sa, sb) = (Store::open(a.path()), Store::open(b.path()));
    let (r, mut ea, mut eb) = (Blobs::default(), Estado::default(), Estado::default());
    let id = caderno(&sa, "Aula");
    rodar_p(&sa, &r, &mut ea);
    rodar_p(&sb, &r, &mut eb);
    // A risca; B só renomeia (caderno.json)
    cadernos::acrescentar_tinta(&sa, id, &lote(2)).unwrap();
    cadernos::renomear(&sb, id, "Aula 2", 5).unwrap();
    rodar_p(&sa, &r, &mut ea);
    let rel = rodar_p(&sb, &r, &mut eb);
    assert!(rel.conflitos.is_empty(), "{rel:?}");
    rodar_p(&sa, &r, &mut ea);
    assert_eq!(cadernos::ler(&sa, id).unwrap().titulo, "Aula 2");
    assert_eq!(
        cadernos::ler_tinta(&sa, id).unwrap(),
        cadernos::ler_tinta(&sb, id).unwrap()
    );
}

#[test]
fn pacote_ilegivel_nao_e_sobrescrito_nem_leva_o_caderno_para_a_lixeira() {
    let a = tempfile::tempdir().unwrap();
    let sa = Store::open(a.path());
    let (r, mut ea) = (Blobs::default(), Estado::default());
    let id = caderno(&sa, "Aula");
    rodar_p(&sa, &r, &mut ea);
    let bom = r.arq.borrow()[&id].clone();
    r.arq.borrow_mut().insert(id, b"isto nao e zip".to_vec());
    cadernos::acrescentar_tinta(&sa, id, &lote(2)).unwrap();
    let p = Pacotes::novo(&r, ea.pacotes().clone());
    let (_, falhas) = sincronizar(&sa, &p, &mut ea, "(c)", 9, &[]).unwrap();
    assert_eq!(falhas.len(), 1);
    assert_eq!(r.arq.borrow()[&id], b"isto nao e zip".to_vec());
    assert!(cadernos::ler(&sa, id).is_ok());
    assert!(!bom.is_empty());
}

#[test]
fn empacotar_duas_vezes_da_os_mesmos_bytes() {
    use super::pacote::empacotar;
    let mut m = BTreeMap::new();
    m.insert("caderno.json".to_string(), b"{}".to_vec());
    m.insert("tinta".to_string(), vec![1, 2, 3]);
    let a = empacotar(&m).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1100));
    assert_eq!(a, empacotar(&m).unwrap());
}
