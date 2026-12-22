# Core (`crates/core`)

Regra de negócio e persistência em Rust puro. É a camada mais testada do projeto.

- **Sem Tauri e sem UI**: `crates/core/Cargo.toml` não lista `tauri`. Se uma função precisa de janela ou evento, ela pertence ao `app`.
- **Sem prosa**: erro é variante tipada; texto para o usuário nasce na UI. O `Display` do erro pode ter detalhe técnico (caminho) para log, mas não é contrato.
- Erro com contexto: `Error::Io { path, source }`; use `.at(path)` (trait `IoContext`) ao propagar falha de disco, para o caminho nunca se perder.
- Sem `unwrap`/`expect` em código de produção (teste pode). Sem `panic!` por dado de entrada.
- Tipo novo de dado do usuário: derive `Serialize`/`Deserialize` com `#[serde(default)]` nos campos opcionais e `skip_serializing_if` para não poluir o arquivo.
- Módulo por assunto (`model`, `store`, `atomic`, `migrate`, mais um por assunto de negócio); `lib.rs` só reexporta.
- Constantes de identidade (sigla, nome da pasta, variável de ambiente) vêm de `app_info.rs`; nunca literal espalhado.
- Teste no próprio arquivo (`#[cfg(test)]`) com `tempfile::tempdir()`; nunca grave na pasta de dados real.
- `cargo fmt --all` e `cargo clippy --workspace --all-targets -- -D warnings` antes de concluir.

Regra de persistência (escrita atômica, sessão tolerante, migração): `docs/rules/persistencia.md`.
