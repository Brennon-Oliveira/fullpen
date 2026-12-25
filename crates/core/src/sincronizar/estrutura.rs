//! A arrumação que a pessoa vê no Drive: pastas da biblioteca como pastas do Drive e cada caderno
//! dentro da sua. Renomear, mover ou mandar para a lixeira pelo Drive chega ao app, e o que se faz
//! no app chega ao Drive.
//!
//! Por campo (nome, pasta mãe), três lados como nos arquivos: o de agora aqui (`L`), o de agora no
//! Drive (`R`) e o da última vez que os dois concordaram (`B`, em `Estado`). Só o Drive mudou: o app
//! acompanha. Só o app mudou, ou os dois: vale o do app. Nunca se perde conteúdo, só arrumação.
//!
//! Os nomes são comparados depois de `nome_seguro`, porque o Drive não guarda `/` e companhia e o
//! título original não deve ser trocado por causa disso.

use super::{Estado, Remoto};
use crate::cadernos;
use crate::error::Result;
use crate::pastas;
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

/// Nome e pasta mãe (`None`: a raiz). Em pasta, `nome` é o nome da pasta; em caderno, o título.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub nome: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mae: Option<Uuid>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Estrutura {
    #[serde(default)]
    pub pastas: BTreeMap<Uuid, Item>,
    #[serde(default)]
    pub cadernos: BTreeMap<Uuid, Item>,
}

/// O que fazer no Drive para ele ficar como o app. A ordem em que vêm já é a de aplicar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mudanca {
    CriarPasta {
        id: Uuid,
        nome: String,
        mae: Option<Uuid>,
    },
    RenomearPasta {
        id: Uuid,
        nome: String,
    },
    MoverPasta {
        id: Uuid,
        mae: Option<Uuid>,
    },
    MoverCaderno {
        id: Uuid,
        pasta: Option<Uuid>,
    },
    RenomearCaderno {
        id: Uuid,
        titulo: String,
    },
    ExcluirPasta {
        id: Uuid,
    },
}

/// O nome que o Drive aceita: sem `/ \ : * ? " < > |` nem controles, sem pontas em branco.
pub fn nome_seguro(nome: &str) -> String {
    let n: String = nome
        .chars()
        .map(|c| {
            if "/\\:*?\"<>|".contains(c) || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect();
    let n = n.trim();
    if n.is_empty() {
        "Sem título".into()
    } else {
        n.into()
    }
}

fn local(store: &Store, so: &BTreeSet<Uuid>) -> Result<Estrutura> {
    let p = pastas::ler(store)?;
    let mut e = Estrutura::default();
    for x in &p.itens {
        e.pastas.insert(
            x.id,
            Item {
                nome: nome_seguro(&x.nome),
                mae: x.mae,
            },
        );
    }
    for c in cadernos::listar(store)? {
        if so.contains(&c.id) {
            e.cadernos.insert(
                c.id,
                Item {
                    nome: nome_seguro(&c.titulo),
                    mae: p.onde.get(&c.id).copied(),
                },
            );
        }
    }
    Ok(e)
}

/// Decide um campo: `(valor, o_app_acompanha)`. O app só acompanha quando só o Drive mudou.
fn escolher<T: Clone + PartialEq>(l: &T, r: &T, b: Option<&T>) -> (T, bool) {
    match b {
        Some(b) if l == b && r != b => (r.clone(), true),
        _ => (l.clone(), false),
    }
}

/// Uma rodada de arrumação. Chamada depois de os arquivos e `pastas.json` sincronizarem.
pub fn reconciliar(
    store: &Store,
    remoto: &dyn Remoto,
    estado: &mut Estado,
    agora_ms: u64,
) -> Result<()> {
    let r = remoto.estrutura()?;
    // só os cadernos que existem dos dois lados: os outros ainda estão subindo ou descendo
    let so: BTreeSet<Uuid> = r.cadernos.keys().copied().collect();
    let l = local(store, &so)?;
    let b = estado.estrutura().clone();

    // pastas: quais existem no alvo
    let mut alvo = Estrutura::default();
    let mut apagar_aqui = Vec::new();
    let mut apagar_la = Vec::new();
    let ids: BTreeSet<Uuid> = l
        .pastas
        .keys()
        .chain(r.pastas.keys())
        .chain(b.pastas.keys())
        .copied()
        .collect();
    for id in &ids {
        match (l.pastas.get(id), r.pastas.get(id), b.pastas.get(id)) {
            (Some(li), Some(ri), bi) => {
                let (nome, _) = escolher(&li.nome, &ri.nome, bi.map(|x| &x.nome));
                let (mae, _) = escolher(&li.mae, &ri.mae, bi.map(|x| &x.mae));
                alvo.pastas.insert(*id, Item { nome, mae });
            }
            // sumiu do Drive: se aqui não mudou desde o acordo, a pessoa a excluiu lá
            (Some(li), None, Some(bi)) if li == bi => apagar_aqui.push(*id),
            // mudou aqui ou nunca esteve no Drive: o app a leva para lá
            (Some(li), None, _) => {
                alvo.pastas.insert(*id, li.clone());
            }
            // excluída aqui
            (None, Some(_), Some(_)) => apagar_la.push(*id),
            _ => {}
        }
    }
    // o que estava dentro de uma pasta que vai embora sobe para a mãe dela
    let sobe = |mae: Option<Uuid>, de: &Estrutura| {
        let mut m = mae;
        for _ in 0..=de.pastas.len() + apagar_aqui.len() + apagar_la.len() {
            match m {
                Some(x) if apagar_aqui.contains(&x) => m = l.pastas.get(&x).and_then(|i| i.mae),
                Some(x) if apagar_la.contains(&x) => m = r.pastas.get(&x).and_then(|i| i.mae),
                _ => break,
            }
        }
        m.filter(|x| de.pastas.contains_key(x))
    };
    let pastas_alvo = alvo.clone();
    for item in alvo.pastas.values_mut() {
        item.mae = sobe(item.mae, &pastas_alvo);
    }
    for id in l.cadernos.keys() {
        let (Some(li), Some(ri)) = (l.cadernos.get(id), r.cadernos.get(id)) else {
            continue;
        };
        let bi = b.cadernos.get(id);
        let (nome, _) = escolher(&li.nome, &ri.nome, bi.map(|x| &x.nome));
        let (mae, _) = escolher(&li.mae, &ri.mae, bi.map(|x| &x.mae));
        alvo.cadernos.insert(
            *id,
            Item {
                nome,
                mae: sobe(mae, &pastas_alvo),
            },
        );
    }

    // 1. o app acompanha (erros de uma troca não impedem as outras: é só arrumação)
    for (id, a) in &alvo.pastas {
        if let Some(li) = l.pastas.get(id)
            && li.nome != a.nome
        {
            let _ = pastas::renomear(store, *id, &a.nome);
        }
    }
    for (id, a) in &alvo.pastas {
        if l.pastas.get(id).is_some_and(|li| li.mae != a.mae) {
            let _ = pastas::mover(store, *id, a.mae);
        }
    }
    for (id, a) in &alvo.cadernos {
        let li = &l.cadernos[id];
        if li.mae != a.mae {
            let _ = pastas::guardar(store, *id, a.mae);
        }
        if li.nome != a.nome {
            let _ = cadernos::renomear(store, *id, &a.nome, agora_ms);
        }
    }
    for id in &apagar_aqui {
        let _ = pastas::excluir(store, *id);
    }

    // 2. o Drive acompanha o app
    let mut m = Vec::new();
    let mut criadas: BTreeSet<Uuid> = BTreeSet::new();
    // mães antes das filhas
    let mut falta: Vec<Uuid> = alvo
        .pastas
        .keys()
        .filter(|i| !r.pastas.contains_key(i))
        .copied()
        .collect();
    while !falta.is_empty() {
        let antes = falta.len();
        falta.retain(|id| {
            let a = &alvo.pastas[id];
            if a.mae
                .is_some_and(|x| !r.pastas.contains_key(&x) && !criadas.contains(&x))
            {
                return true;
            }
            m.push(Mudanca::CriarPasta {
                id: *id,
                nome: a.nome.clone(),
                mae: a.mae,
            });
            criadas.insert(*id);
            false
        });
        if falta.len() == antes {
            break;
        }
    }
    for (id, a) in &alvo.pastas {
        let Some(ri) = r.pastas.get(id) else { continue };
        if ri.nome != a.nome {
            m.push(Mudanca::RenomearPasta {
                id: *id,
                nome: a.nome.clone(),
            });
        }
        if ri.mae != a.mae {
            m.push(Mudanca::MoverPasta {
                id: *id,
                mae: a.mae,
            });
        }
    }
    for (id, a) in &alvo.cadernos {
        let ri = &r.cadernos[id];
        if ri.mae != a.mae {
            m.push(Mudanca::MoverCaderno {
                id: *id,
                pasta: a.mae,
            });
        }
        if ri.nome != a.nome {
            m.push(Mudanca::RenomearCaderno {
                id: *id,
                titulo: a.nome.clone(),
            });
        }
    }
    for id in apagar_la {
        m.push(Mudanca::ExcluirPasta { id });
    }
    if !m.is_empty() {
        remoto.aplicar(&m)?;
    }
    estado.definir_estrutura(alvo);
    Ok(())
}
