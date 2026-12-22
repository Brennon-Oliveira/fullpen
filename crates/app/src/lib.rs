// Montagem do app. `main.rs` só chama `run()`. Tudo o que tem lógica fica em
// módulos por assunto: `commands/` (IPC), `state`, `lock`, `error`, `util`.

// `pub mod` de propósito: a base oferece helpers que as features ainda não usam
// (`parse_id`, `IpcError::io`...), e item público de crate de biblioteca não
// gera aviso de código morto.
pub mod commands;
pub mod dev;
pub mod error;
pub mod instancia_unica;
pub mod janelas;
pub mod janelas_item;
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
    // a instância única precisa vir antes de qualquer outro plugin
    let builder = builder.plugin(instancia_unica::plugin());
    let builder = builder.plugin(tauri_plugin_opener::init());
    // [PONTO DE EXTENSÃO] demais plugins (updater, os...).

    builder
        .manage(AppState::new(store))
        .manage(instancia_unica::OpenPaths::from_process_args())
        .manage(janelas::JanelasState::default())
        .setup(|app| {
            janelas::restore_windows(app.handle())?;
            Ok(())
        })
        .invoke_handler(commands::handlers())
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo");
}
