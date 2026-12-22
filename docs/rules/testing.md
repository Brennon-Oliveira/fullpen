# Testes

## Onde fica cada coisa

| O quê | Onde | Como rodar |
|---|---|---|
| Teste do core | `#[cfg(test)]` no próprio arquivo de `crates/core/src` | `cargo test -p fullpen-core` |
| Teste do app | `#[cfg(test)]` no arquivo, ou `crates/app/tests/` | `cargo test --workspace` |
| Teste da UI | `<nome>.test.ts` ao lado do arquivo testado | `pnpm --dir ui run test` |
| Teste dos scripts | `scripts/*.test.mjs` com `node:test` | `node --test 'scripts/**/*.test.mjs'` |

## Regras

- **Disco só em pasta temporária**: `tempfile::tempdir()` e `Store::open(dir)`; nunca a pasta de dados real. A variável `<SIGLA>_DATA_DIR` existe para isso.
- Lógica nova leva teste na mesma camada em que mora. Bug corrigido leva o teste que o reproduzia, escrito antes da correção quando der.
- Teste da UI roda sem DOM sempre que possível (a lógica pura fica separada do DOM). Quando precisar de DOM, o arquivo declara o ambiente (jsdom) no topo.
- Tempo, aleatório e sistema de arquivos entram por parâmetro, para o teste controlar.
- Teste de formato gravado (sessão, migração) usa um JSON literal da versão anterior, não o resultado do código atual.
- Teste de comando IPC testa a função do core que ele chama; o `app` só precisa de teste próprio onde adapta algo (parse, erro).

## Antes de concluir

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --dir ui run typecheck && pnpm --dir ui run lint && pnpm --dir ui run test
pnpm --dir ui run build
```

Mudança só de docs não exige a suíte. Build do Windows: `docs/rules/build-windows.md`.
