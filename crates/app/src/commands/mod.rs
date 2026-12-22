// Registro dos comandos IPC, um arquivo por assunto. Para um comando novo:
//   1. escreva-o no arquivo do assunto (`#[tauri::command]`, devolve `IpcResult<T>`);
//   2. liste-o em `handlers()` abaixo, pelo caminho `assunto::nome`;
//   3. acrescente o método correspondente em `ui/src/api.ts`.
// Módulos e features acrescentam o seu `pub mod` e as suas linhas na lista.

pub mod instancia_unica;
pub mod system;
// [PONTO DE EXTENSÃO] `pub mod <assunto>;` das features e módulos

/// Lista de comandos entregue a `invoke_handler`.
pub fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        system::open_url,
        system::app_version,
        system::is_dev_build,
        instancia_unica::take_open_paths,
        // [PONTO DE EXTENSÃO] `assunto::comando,` das features e módulos
    ]
}
