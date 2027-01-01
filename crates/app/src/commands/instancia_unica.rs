// Comando IPC da fila de caminhos da instância única.

use crate::error::IpcResult;
use crate::instancia_unica::OpenPaths;
use std::path::{Path, PathBuf};
use tauri::State;

/// Onde o Android deixa o que o sistema pediu para abrir (`MainActivity.kt` copia o conteúdo do
/// `content://` para cá, já que o Rust não lê esse endereço) e para onde a leitura o move.
const PEDIDOS: &str = "abrir";
const LIDOS: &str = "abrir-lidos";
/// O arquivo lido fica um tempo, porque a interface o abre depois de recebê-lo.
const GUARDA_LIDOS_S: u64 = 24 * 60 * 60;

/// Retira os arquivos que o Android copiou para `cache/abrir/`. Cada um vai para `cache/abrir-lidos/`
/// (não é listado de novo) e os lidos há mais de um dia são apagados. Só `.fullpen` e as cópias
/// terminadas: o que ainda está sendo copiado tem outro nome (`.part`).
#[cfg_attr(not(mobile), allow(dead_code))]
fn retirar_pedidos(cache: &Path) -> Vec<PathBuf> {
    let lidos = cache.join(LIDOS);
    if let Ok(entradas) = std::fs::read_dir(&lidos) {
        for e in entradas.flatten() {
            let velho = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|d| d.as_secs() > GUARDA_LIDOS_S);
            if velho {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    let mut out = Vec::new();
    let Ok(entradas) = std::fs::read_dir(cache.join(PEDIDOS)) else {
        return out;
    };
    let mut nomes: Vec<_> = entradas
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "fullpen") && e.path().is_file())
        .map(|e| e.path())
        .collect();
    nomes.sort();
    if nomes.is_empty() || std::fs::create_dir_all(&lidos).is_err() {
        return out;
    }
    for (i, de) in nomes.into_iter().enumerate() {
        let Some(nome) = de.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let para = lidos.join(format!("{}-{i}-{nome}", std::process::id()));
        if std::fs::rename(&de, &para).is_ok() {
            out.push(para);
        }
    }
    out
}

/// Entrega (e esvazia) os caminhos pedidos pelo sistema que a janela principal ainda não abriu.
#[tauri::command]
pub fn take_open_paths(app: tauri::AppHandle, queue: State<OpenPaths>) -> IpcResult<Vec<PathBuf>> {
    #[cfg_attr(not(mobile), allow(unused_mut))]
    let mut paths = queue.take()?;
    #[cfg(mobile)]
    {
        use tauri::Manager;
        if let Ok(cache) = app.path().app_cache_dir() {
            paths.extend(retirar_pedidos(&cache));
        }
    }
    #[cfg(not(mobile))]
    let _ = &app;
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retira_so_as_copias_prontas_e_nao_lista_de_novo() {
        let d = tempfile::tempdir().unwrap();
        let abrir = d.path().join(PEDIDOS);
        std::fs::create_dir_all(&abrir).unwrap();
        std::fs::write(abrir.join("a.fullpen"), b"x").unwrap();
        std::fs::write(abrir.join("b.fullpen.part"), b"x").unwrap();
        std::fs::write(abrir.join("c.txt"), b"x").unwrap();
        let achados = retirar_pedidos(d.path());
        assert_eq!(achados.len(), 1);
        assert!(achados[0].is_file() && achados[0].starts_with(d.path().join(LIDOS)));
        assert!(abrir.join("b.fullpen.part").exists());
        assert!(retirar_pedidos(d.path()).is_empty());
        // sem a pasta, nada acontece
        assert!(retirar_pedidos(&d.path().join("nao-existe")).is_empty());
    }
}
