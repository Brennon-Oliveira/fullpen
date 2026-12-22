use crate::error::{Error, IoContext, Result};
use std::io::Write;
use std::path::Path;
use std::time::Duration;

/// Tentativas de trocar o arquivo, com esperas de 5, 10, 20... ms entre elas (0,6 s ao todo).
const TENTATIVAS: u32 = 8;

/// Escreve `bytes` em `path` de forma atômica: arquivo temporário no mesmo
/// diretório, `fsync` e `rename`. Em queda de energia sobra o conteúdo antigo
/// ou o novo, nunca um arquivo pela metade.
///
/// No Windows a troca é recusada enquanto outro programa (antivírus, indexador) tem o destino
/// aberto. Isso dura um instante: vale insistir antes de dar a gravação por perdida.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(dir).at(dir)?;
    let mut tmp = tempfile::Builder::new()
        .prefix(".tmp-")
        .tempfile_in(dir)
        .at(dir)?;
    tmp.write_all(bytes).at(path)?;
    tmp.as_file().sync_all().at(path)?;
    let mut tentativa = 0;
    loop {
        match tmp.persist(path) {
            Ok(_) => return Ok(()),
            Err(e)
                if e.error.kind() == std::io::ErrorKind::PermissionDenied
                    && tentativa + 1 < TENTATIVAS =>
            {
                std::thread::sleep(Duration::from_millis(5 << tentativa));
                tentativa += 1;
                tmp = e.file;
            }
            Err(e) => {
                return Err(Error::Io {
                    path: path.to_path_buf(),
                    source: e.error,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overwrites_and_leaves_no_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        write_atomic(&file, b"um").unwrap();
        write_atomic(&file, b"dois").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"dois");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    #[cfg(windows)]
    fn insiste_enquanto_outro_programa_segura_o_arquivo() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        write_atomic(&file, b"um").unwrap();
        let preso = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&file)
            .unwrap();
        let solta = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(60));
            drop(preso);
        });
        write_atomic(&file, b"dois").unwrap();
        solta.join().unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"dois");
    }

    #[test]
    fn creates_missing_parent_directories() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a").join("b").join("c.txt");
        write_atomic(&file, b"x").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"x");
    }
}
