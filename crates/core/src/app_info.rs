//! Identidade do app no núcleo. É o único arquivo do `core` com nome do produto:
//! o resto do código importa daqui.

/// Sigla em minúsculas (nome de pasta, prefixos).
pub const APP_SIGLA: &str = "fullpen";

/// Variável de ambiente que sobrescreve a pasta de dados (dev e testes).
/// Forma: SIGLA em maiúsculas + `_DATA_DIR`.
pub const DATA_DIR_ENV: &str = "FULLPEN_DATA_DIR";

/// Nome da pasta de dados dentro do diretório de dados do SO.
pub const DATA_DIR_NAME: &str = "fullpen";
