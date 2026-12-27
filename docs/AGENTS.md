# Fullpen

Cadernos de escrita à mão com tela infinita, caneta com pressão e anotação de PDFs, para Windows. App desktop Rust + Tauri 2 com interface em TypeScript sem framework (Vite). Textos da interface, docs e commits em português.

Arquitetura: `docs/architecture/overview.md`. Fronteira UI, IPC e Rust: `docs/architecture/boundary.md`. Motor de tinta, PDF e formato em disco: `docs/architecture/tinta.md`.

## Arquitetura

```
crates/core   regras e persistência, em Rust puro (sem Tauri, sem UI): Store, escrita atômica,
              sessão tolerante, migração por version, erro com caminho
crates/app    casca Tauri 2: comandos IPC por assunto (commands/), state, lock, error (IpcError), util
              capabilities/ permissões mínimas; tauri.conf.json (CSP restritiva)
ui/           TypeScript + Vite: moldura, registro único de comandos (menu, paleta e atalhos),
              ponte IPC (api.ts), prefs, tema
scripts/      windows-build.mjs (build e hook), lib/host.mjs
crates/app/windows/   ganchos NSIS (associação de arquivos)
scripts/release.mjs   instalador assinado e publicação da versão
scripts/gerar-licencas.mjs  gera THIRD_PARTY_LICENSES.md (vai no instalador)
```

Janelas, abas e grade: módulo `janelas` (Rust genérico em `crates/app`, TS puro em `ui/src`). Ver `overview.md`.
Uma instância só: arquivos abertos pelo sistema chegam à instância viva pela fila `open_paths`.

Cada funcionalidade nova entra como uma linha na tabela "onde mora" de `docs/architecture/overview.md`, não como parágrafo aqui.

## Rodar e testar

Pré-requisitos: Rust (via `rust-toolchain.toml`), Node, pnpm, `cargo-tauri` major 2.

```sh
pnpm --dir ui install
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace                  # core e app
pnpm --dir ui run typecheck
pnpm --dir ui run lint                  # Biome
pnpm --dir ui run test                  # vitest
pnpm --dir ui run build
node --test 'scripts/**/*.test.mjs'      # testes dos scripts
cargo tauri dev                         # app em desenvolvimento (na pasta crates/app)
node scripts/windows-build.mjs doctor   # confere as pré-condições do build do Windows
node scripts/windows-build.mjs build --dev --run   # build de desenvolvimento (convive com o app instalado)
node scripts/windows-build.mjs build --installer   # instalador do Windows (nativo ou cross-compile)
cd crates/app && cargo tauri android build --apk --target aarch64   # APK do celular (docs/rules/build-android.md)
```

Não há CI: testes e build rodam localmente. O build do Windows muda conforme o host (regra em `docs/rules/build-windows.md`).

## Convenções

- Código e identificadores seguem o que já existe no módulo; texto de UI, docs e commits em português.
- Mudou comportamento, arquitetura, comando ou convenção: atualize `docs/` no mesmo commit.
- Comandos IPC: um arquivo por assunto em `crates/app/src/commands/`, registrados em `commands/mod.rs`; lock só pelo helper `lock()`; erro sempre `IpcError` (enum com `code`). Regra em `docs/rules/comandos-ipc.md`.
- Regra de negócio vai no `core` (testável sem Tauri). O `app` só adapta: lê estado, chama o core, devolve.
- Ação do usuário (menu, paleta, atalho) é um comando do registro único (`ui/src/commands.ts`); nunca um atalho escrito à mão em outro lugar.
- Preferências do usuário: só por `readSetting`/`writeSetting` (`prefs.ts`), com prefixo do app.
- Versão do app: só em `[workspace.package].version` do `Cargo.toml` da raiz.
- Ao terminar qualquer ajuste que mexa em código do app ou da UI, gere o build de desenvolvimento de Windows e reporte o resultado (`docs/rules/build-windows.md`); o hook de parada avisa quando está pendente.
- Commits: `docs/rules/commits.md`.
- Persistência: `docs/rules/persistencia.md`.
- Publicar uma versão (notas, versão do workspace, tag e testes): skill `versao`.
- Licenças e dependências (nada de copyleft forte; arquivo de avisos gerado): `docs/rules/licencas.md`.
- A mesma skill gera o instalador assinado e publica o release (`scripts/release.mjs`).

## Contexto no Cortex (BranaOS Labs)

O detalhe deste app (estado, decisões, releases, chamados, sites, onde ficam as chaves) mora no Cortex, no contexto `branaos-labs`, na nota `app-fullpen`. Antes de trabalhar, leia essa nota pelo conector do Cortex (`entrar_contexto` e `ler_nota`, passando `contexto=["branaos-labs"]`).

**Mantenha-a em dia:** quando a ferramenta evoluir (recurso novo, decisão, versão publicada, mudança de fluxo, de infraestrutura ou de site), atualize a nota no mesmo trabalho. Dado que depende do código fica no `/docs` deste repositório; no Cortex vai o porquê, o estado e as decisões. Nunca grave segredo, senha ou chave nas notas, só onde ficam.

## Segurança

- Sem segredos no repositório.
- A chave de assinatura das atualizações fica fora dele (caminho e cuidados em `docs/rules/build-windows.md`); perdê-la quebra a atualização de quem já instalou.
- Argumento de comando IPC é entrada do usuário: valide (`parse_id`, esquemas permitidos em `open_url`) antes de usar. O app só lê e grava o que o usuário abriu ou salvou explicitamente.
- Nunca sobrescreva arquivo do usuário sem escrita atômica.
- Permissões em `capabilities/`: o mínimo para cada janela. Plugin chamado só pelo Rust não precisa de permissão.
- CSP restritiva em `tauri.conf.json`: não afrouxe para resolver um erro; descubra a origem bloqueada.

## Índice docs/

| Caminho | Conteúdo |
|---|---|
| `docs/architecture/overview.md` | Camadas, "onde mora" cada tipo de regra |
| `docs/architecture/boundary.md` | O que cada lado (UI, IPC, Rust) nunca faz |
| `docs/architecture/tinta.md` | Da caneta à tela, PDF, diário em disco |
| `docs/patterns/` | Padrões canônicos: ponte IPC e erros, registro de comandos, tema e preferências |
| `docs/rules/` | Regras por assunto (client-ui, comandos-ipc, server-domain, persistencia, build-windows, build-android, testing) |
| `docs/rules/licencas.md` | Dependências aceitas e arquivo de avisos |
| `docs/skills/` | `versao` |
| `docs/padroes.md` | Padrões aplicados e respostas usadas na criação |
