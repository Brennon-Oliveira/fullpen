// Registro dos comandos IPC, um arquivo por assunto. Para um comando novo:
//   1. escreva-o no arquivo do assunto (`#[tauri::command]`, devolve `IpcResult<T>`);
//   2. liste-o em `handlers()` abaixo, pelo caminho `assunto::nome`;
//   3. acrescente o método correspondente em `ui/src/api.ts`.
// Módulos e features acrescentam o seu `pub mod` e as suas linhas na lista.

pub mod cadernos;
pub mod escrita;
pub mod exportar;
pub mod instancia_unica;
pub mod janelas;
pub mod pastas;
pub mod sincronizacao;
pub mod system;
pub mod updater;
// [PONTO DE EXTENSÃO] `pub mod <assunto>;` das features e módulos

/// Lista de comandos entregue a `invoke_handler`.
pub fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        system::open_url,
        system::app_version,
        system::is_dev_build,
        instancia_unica::take_open_paths,
        janelas::load_window,
        janelas::save_window,
        janelas::close_item,
        janelas::list_windows,
        janelas::move_tab,
        janelas::new_window,
        janelas::prewarm,
        janelas::drag_start,
        janelas::drag_move,
        janelas::drag_cancel,
        janelas::drop_tab,
        janelas::drag_accept,
        janelas::window_ready,
        sincronizacao::sync_estado,
        sincronizacao::sync_entrar,
        sincronizacao::sync_sair,
        sincronizacao::sync_agora,
        updater::check_update,
        updater::download_update,
        updater::install_update,
        updater::release_notes,
        updater::startup_release_notes,
        updater::open_changelog,
        cadernos::cadernos_listar,
        cadernos::caderno_criar,
        cadernos::caderno_ler,
        cadernos::caderno_renomear,
        cadernos::caderno_papel,
        cadernos::caderno_cor,
        cadernos::caderno_lateral,
        cadernos::caderno_folhas,
        cadernos::caderno_vista,
        cadernos::caderno_excluir,
        cadernos::caderno_restaurar,
        cadernos::caderno_importar,
        cadernos::escolher_arquivos,
        cadernos::caderno_focar,
        cadernos::tinta_ler,
        cadernos::tinta_gravar,
        cadernos::textos_ler,
        cadernos::textos_gravar,
        cadernos::miniatura_ler,
        cadernos::miniatura_gravar,
        cadernos::pdf_bloco,
        escrita::escrita_procurar,
        escrita::escrita_converter,
        exportar::caderno_exportar,
        pastas::pastas_ler,
        pastas::pasta_criar,
        pastas::pasta_renomear,
        pastas::pasta_excluir,
        pastas::pasta_mover,
        pastas::caderno_guardar,
        // [PONTO DE EXTENSÃO] `assunto::comando,` das features e módulos
    ]
}
