// Instância única com fila de caminhos. Uma segunda execução (duplo clique num arquivo, "Abrir
// com", linha de comando) não abre outro processo: o plugin avisa a primeira, que traz a janela
// principal à frente e recebe os caminhos. Os caminhos ficam numa fila (`OpenPaths`), e a janela
// principal os retira com o comando `take_open_paths` ao ouvir o evento `open-paths` e, uma vez,
// ao iniciar (a primeira execução também recebe arquivos pela linha de comando).
//
// O evento é só um aviso, sem dados: a fila é a fonte. Assim nada se perde quando o evento chega
// antes de a interface estar pronta para ouvi-lo.

use crate::error::IpcResult;
use crate::lock::lock;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
#[cfg(desktop)]
use tauri::Manager;
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, Runtime, plugin::TauriPlugin};

/// Rótulo da janela principal (o do `tauri.conf.json`).
#[cfg(desktop)]
const MAIN: &str = "main";

/// Evento "há caminhos na fila" (a interface o ouve com `watchOpenPaths`).
pub const EVENT_OPEN_PATHS: &str = "open-paths";

/// Caminhos de arquivo dos argumentos (sem o executável e sem opções), absolutos: uma segunda
/// instância pode ter sido chamada de outra pasta.
pub fn paths_from_args(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-') && !a.is_empty())
        .map(|a| {
            // no Windows os argumentos são sempre caminhos
            let uri = if cfg!(windows) {
                None
            } else {
                file_uri_to_path(a)
            };
            let p = PathBuf::from(uri.as_deref().unwrap_or(a));
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .collect()
}

/// `file:///home/x/a%20b.txt` vira `/home/x/a b.txt`. Alguns gerenciadores de arquivos do Linux
/// passam URIs em vez de caminhos. Outros esquemas (e URIs com host que não seja local) não valem.
pub fn file_uri_to_path(arg: &str) -> Option<String> {
    let rest = arg.strip_prefix("file://")?;
    let path = rest.strip_prefix("localhost").unwrap_or(rest);
    if !path.starts_with('/') {
        return None;
    }
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| (b as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).ok()
}

/// Fila de caminhos pedidos pelo sistema que a janela principal ainda não abriu.
/// Registre com `.manage(OpenPaths::from_process_args())`.
#[derive(Default)]
pub struct OpenPaths(Mutex<Vec<PathBuf>>);

impl OpenPaths {
    /// Fila inicial: os arquivos que o sistema passou ao iniciar o processo.
    pub fn from_process_args() -> Self {
        let args: Vec<String> = std::env::args_os()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        let paths = match std::env::current_dir() {
            Ok(cwd) => paths_from_args(&args, &cwd),
            Err(_) => Vec::new(),
        };
        Self(Mutex::new(paths))
    }

    pub fn push(&self, paths: Vec<PathBuf>) -> IpcResult<()> {
        lock(&self.0)?.extend(paths);
        Ok(())
    }

    /// Entrega (e esvazia) a fila.
    pub fn take(&self) -> IpcResult<Vec<PathBuf>> {
        Ok(std::mem::take(&mut *lock(&self.0)?))
    }
}

/// O plugin. Tem de ser o PRIMEIRO plugin do `Builder`: ele precisa agir antes de qualquer outra
/// inicialização para a segunda instância encerrar logo.
#[cfg(desktop)]
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_single_instance::init(|app: &AppHandle<R>, args, cwd| {
        let paths = paths_from_args(&args, Path::new(&cwd));
        if !paths.is_empty() {
            if let Some(queue) = app.try_state::<OpenPaths>()
                && let Err(err) = queue.push(paths)
            {
                eprintln!("não foi possível enfileirar os caminhos: {err}");
            }
            // só um aviso: a janela principal retira a fila com `take_open_paths`
            let _ = app.emit_to(MAIN, EVENT_OPEN_PATHS, ());
        }
        if let Some(w) = app.get_webview_window(MAIN) {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn arguments_become_absolute_paths_without_exe_or_options() {
        let cwd = std::env::temp_dir();
        let abs = cwd.join("fora").join("b.txt");
        let list = args(&[
            "app.exe",
            "--flag",
            "a.txt",
            abs.to_str().unwrap_or_default(),
            "",
        ]);
        let got = paths_from_args(&list, &cwd);
        assert_eq!(got, vec![cwd.join("a.txt"), abs]);
    }

    #[test]
    fn file_uris_are_decoded_and_remote_hosts_refused() {
        assert_eq!(
            file_uri_to_path("file:///home/a/meu%20arquivo%C3%A9.txt").as_deref(),
            Some("/home/a/meu arquivoé.txt")
        );
        assert_eq!(
            file_uri_to_path("file://localhost/a%zz").as_deref(),
            Some("/a%zz")
        );
        assert_eq!(file_uri_to_path("file://host/x"), None);
        assert_eq!(file_uri_to_path("https://a.com/x"), None);
        assert_eq!(file_uri_to_path("/home/a"), None);
    }

    #[cfg(not(windows))]
    #[test]
    fn uri_arguments_become_plain_paths() {
        let list = args(&["app", "file:///tmp/a%20b"]);
        let got = paths_from_args(&list, Path::new("/pasta"));
        assert_eq!(got, vec![PathBuf::from("/tmp/a b")]);
    }

    #[test]
    fn no_arguments_means_no_paths() {
        assert!(paths_from_args(&args(&["app.exe"]), &std::env::temp_dir()).is_empty());
        assert!(paths_from_args(&[], &std::env::temp_dir()).is_empty());
    }

    #[test]
    fn queue_delivers_once_and_empties() {
        let q = OpenPaths::default();
        q.push(vec![PathBuf::from("a"), PathBuf::from("b")])
            .unwrap();
        q.push(vec![PathBuf::from("c")]).unwrap();
        assert_eq!(q.take().unwrap().len(), 3);
        assert!(q.take().unwrap().is_empty());
    }
}
