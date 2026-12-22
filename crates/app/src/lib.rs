// Montagem do app. `main.rs` só chama `run()`. Tudo o que tem lógica fica em
// módulos por assunto: `commands/` (IPC), `state`, `lock`, `error`, `util`.

// `pub mod` de propósito: a base oferece helpers que as features ainda não usam
// (`parse_id`, `IpcError::io`...), e item público de crate de biblioteca não
// gera aviso de código morto.
pub mod commands;
pub mod dev;
pub mod error;
pub mod lock;
pub mod state;
pub mod util;

use state::AppState;

pub fn run() {
    let store = dev::open_store().expect("diretório de dados indisponível");
    if let Err(err) = store.note_running_version(env!("CARGO_PKG_VERSION")) {
        eprintln!("não foi possível registrar a versão em execução: {err}");
    }

    let builder = tauri::Builder::default();
    // [PONTO DE EXTENSÃO] plugins que precisam vir primeiro (instância única) entram aqui.
    let builder = builder.plugin(tauri_plugin_opener::init());
    // [PONTO DE EXTENSÃO] demais plugins (updater, os...).

    builder
        .manage(AppState::new(store))
        .invoke_handler(commands::handlers())
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo");
}
