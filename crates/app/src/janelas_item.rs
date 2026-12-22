// Ganchos do projeto para o módulo de janelas. O módulo não sabe o que é um item:
// `commands/janelas.rs` chama estas três peças.
//
// Aqui o item é uma aba de caderno. A id da aba nasce a cada abertura (uma aba fechada nunca
// ressuscita, ver `JanelasState::closed`); o caderno vai no campo extra `caderno`.

use crate::commands::cadernos::agora_ms;
use crate::error::IpcResult;
use crate::state::AppState;
use app_core::Item;
use app_core::cadernos::{Papel, Tipo};

/// A janela principal nunca fica sem item: ao abrir vazia, `load_window` cria um com `new_item`.
/// Aqui é `false`: sem abas, a principal mostra a biblioteca.
pub const MAIN_ALWAYS_HAS_ITEM: bool = false;

/// Aba nova, com um caderno novo e sem título.
pub fn new_item(state: &AppState) -> IpcResult<Item> {
    let caderno = app_core::cadernos::criar(
        &state.store,
        "",
        Tipo::default(),
        Papel::default(),
        agora_ms(),
    )?;
    let mut item = Item::fresh();
    item.extra
        .insert("caderno".into(), caderno.id.to_string().into());
    Ok(item)
}

/// Protege campos que a interface não pode alterar ao gravar a janela (`save_window`): uma aba
/// nunca troca de caderno.
pub fn reconcile(stored: &Item, incoming: &mut Item) {
    if let Some(c) = stored.extra.get("caderno") {
        incoming.extra.insert("caderno".into(), c.clone());
    }
}
