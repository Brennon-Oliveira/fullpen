use super::*;
use crate::cadernos::{Papel, Tipo};
use crate::pastas;
use std::cell::RefCell;

#[derive(Default)]
struct Memoria(RefCell<BTreeMap<Uuid, BTreeMap<String, Vec<u8>>>>);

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
        self.0
            .borrow_mut()
            .entry(id)
            .or_default()
            .insert(nome.into(), bytes.to_vec());
        Ok(hash(bytes))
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
