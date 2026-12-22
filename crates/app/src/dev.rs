// Build de desenvolvimento (feature `dev-build`): convive com o app instalado sem dividir nada com
// ele. A feature escolhe outra pasta de dados e desliga o que alcançaria o instalado (atualização
// automática, atalho global). Identificador, nome e ícone mudam pelo `tauri.dev.conf.json`, passado
// em `TAURI_CONFIG` só nessa compilação (`node scripts/windows-build.mjs build --dev`).
//
// Regra: todo recurso que registre algo global no sistema confere `DEV_BUILD` antes.

use app_core::app_info::DATA_DIR_NAME;
use app_core::{Result, Store};

pub const DEV_BUILD: bool = cfg!(feature = "dev-build");

/// Nome da pasta de dados conforme o tipo de build.
fn data_dir_name(dev: bool) -> String {
    if dev {
        format!("{DATA_DIR_NAME}-dev")
    } else {
        DATA_DIR_NAME.to_string()
    }
}

pub fn open_store() -> Result<Store> {
    Store::open_default_named(&data_dir_name(DEV_BUILD))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dev_build_uses_another_data_folder() {
        assert_eq!(data_dir_name(false), DATA_DIR_NAME);
        assert_ne!(data_dir_name(true), data_dir_name(false));
    }
}
