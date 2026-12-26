// Montagem do app. `main.rs` só chama `run()`. Tudo o que tem lógica fica em
// módulos por assunto: `commands/` (IPC), `state`, `lock`, `error`, `util`.

// `pub mod` de propósito: a base oferece helpers que as features ainda não usam
// (`parse_id`, `IpcError::io`...), e item público de crate de biblioteca não
// gera aviso de código morto.
pub mod commands;
pub mod dev;
pub mod drive;
pub mod embedded_notes;
pub mod error;
pub mod escrita;
pub mod imagem;
pub mod instancia_unica;
pub mod janelas;
pub mod janelas_item;
pub mod lock;
pub mod pdf;
pub mod state;
pub mod util;

use state::AppState;
use tauri::Manager;

/// Abre o `Store` da pasta de dados do sistema. No computador é `%APPDATA%\fullpen` (ou o que
/// `FULLPEN_DATA_DIR` disser); no celular o sistema escolhe a pasta privada do app, que só o
/// Tauri sabe qual é (`dirs` não conhece o Android).
fn abrir_store(app: &tauri::AppHandle) -> Result<app_core::Store, Box<dyn std::error::Error>> {
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(dev::open_store()?)
    }
    #[cfg(mobile)]
    {
        let pasta = app.path().app_data_dir()?;
        Ok(app_core::Store::open(pasta))
    }
}

/// A pasta de dados do app (onde o celular guarda o token do Drive). No computador não é usada: o
/// token vai para o Gerenciador de Credenciais.
fn dados_do_app(app: &tauri::AppHandle) -> std::path::PathBuf {
    #[cfg(mobile)]
    {
        app.path().app_data_dir().unwrap_or_default()
    }
    #[cfg(desktop)]
    {
        let _ = app;
        std::path::PathBuf::new()
    }
}

/// O Google devolve o login para um endereço do próprio app; o sistema o entrega aqui e o login que
/// espera o recebe (`drive::oauth::entregar`).
#[cfg(mobile)]
fn ligar_retorno_do_login(app: &tauri::AppHandle) {
    use tauri_plugin_deep_link::DeepLinkExt;
    app.deep_link().on_open_url(|evento| {
        for url in evento.urls() {
            drive::oauth::entregar(url.as_str());
        }
    });
}

// `mobile_entry_point` gera a função que o Android chama ao carregar a biblioteca; no computador
// o atributo não faz nada e `main.rs` chama `run()`.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // a instância única precisa vir antes de qualquer outro plugin (só no computador: o celular
    // tem uma janela só e o sistema já cuida de abrir o app de novo)
    #[cfg(desktop)]
    let builder = builder.plugin(instancia_unica::plugin());
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    // [PONTO DE EXTENSÃO] demais plugins (os...).

    builder
        .manage(instancia_unica::OpenPaths::from_process_args())
        .manage(janelas::JanelasState::default())
        .manage(pdf::Pdfs::default())
        .manage(escrita::Leitor::default())
        .setup(|app| {
            // o estado depende do `Store`, e no celular a pasta só existe depois que o app nasce
            let store = abrir_store(app.handle())?;
            let previous_version = store.previous_version();
            let just_updated = store
                .note_running_version(env!("CARGO_PKG_VERSION"))
                .unwrap_or_else(|err| {
                    eprintln!("não foi possível registrar a versão em execução: {err}");
                    false
                });
            app.manage(AppState::new(store));
            app.manage(commands::sincronizacao::Sincronia::novo(&dados_do_app(
                app.handle(),
            )));
            #[cfg(mobile)]
            ligar_retorno_do_login(app.handle());
            app.manage(commands::updater::UpdaterState::new(
                previous_version,
                just_updated,
            ));
            janelas::restore_windows(app.handle())?;
            escrita::comecar(app.handle().clone())?;
            commands::sincronizacao::comecar(app.handle().clone());
            let app = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let agora = commands::cadernos::agora_ms();
                app_core::cadernos::esvaziar_lixeira(&app.state::<AppState>().store, agora);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // a reserva e a sombra ficam escondidas: sem isto o processo seguiria vivo, sem janela à
            // vista, e a instância única impediria abrir o app de novo. As flutuantes já gravaram e
            // fecharam antes (`ui/src/cadernos/encerrar.ts`).
            if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(commands::handlers())
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo");
}
