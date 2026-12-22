// Ganchos do projeto para o módulo de janelas. O módulo não sabe o que é um item (aba, cartão,
// documento): `commands/janelas.rs` chama estas três peças. Preencha conforme o projeto.

use crate::error::IpcResult;
use crate::state::AppState;
use app_core::Item;

/// A janela principal nunca fica sem item: ao abrir vazia, `load_window` cria um com `new_item`.
/// Aqui é `false`: sem abas, a principal mostra a biblioteca.
pub const MAIN_ALWAYS_HAS_ITEM: bool = false;

/// Cria um item novo (usado por `load_window` e por `new_window`). Se o projeto guarda o conteúdo
/// do item fora da sessão (um arquivo por item no `Store`, por exemplo), crie-o aqui também.
/// O corpo padrão devolve um item vazio, com id novo e sem campos do projeto.
pub fn new_item(_state: &AppState) -> IpcResult<Item> {
    Ok(Item::fresh())
}

/// Protege campos que a interface não pode alterar ao gravar a janela (`save_window`): copie do
/// guardado (`stored`) para o recebido (`incoming`) o que só o Rust escreve (um tipo fixo, um
/// carimbo de arquivo). O padrão não protege nada.
pub fn reconcile(_stored: &Item, _incoming: &mut Item) {}
