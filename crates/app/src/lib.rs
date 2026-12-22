// Montagem do app. `main.rs` só chama `run()`. Tudo o que tem lógica fica em
// módulos por assunto: `commands/` (IPC), `state`, `lock`, `error`, `util`.

// `pub mod` de propósito: a base oferece helpers que as features ainda não usam
// (`parse_id`, `IpcError::io`...), e item público de crate de biblioteca não
// gera aviso de código morto.
pub mod commands;
pub mod dev;
pub mod embedded_notes;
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
    let previous_version = store.previous_version();
    let just_updated = store
        .note_running_version(env!("CARGO_PKG_VERSION"))
        .unwrap_or_else(|err| {
            eprintln!("não foi possível registrar a versão em execução: {err}");
            false
        });

    let builder = tauri::Builder::default();
    // a instância única precisa vir antes de qualquer outro plugin
    let builder = builder.plugin(instancia_unica::plugin());
    let builder = builder.plugin(tauri_plugin_opener::init());
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    // [PONTO DE EXTENSÃO] demais plugins (os...).

    builder
        .manage(AppState::new(store))
        .manage(instancia_unica::OpenPaths::from_process_args())
        .manage(janelas::JanelasState::default())
        .manage(commands::updater::UpdaterState::new(
            previous_version,
            just_updated,
        ))
        .setup(|app| {
            janelas::restore_windows(app.handle())?;
            Ok(())
        })
        .invoke_handler(commands::handlers())
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo");
}
