# Fronteira UI, IPC e Rust

Três lados, uma ponte. A fronteira existe para que cada lado seja testável sozinho e para que nada de sensível ou textual atravesse do lado errado.

## O que cada lado nunca faz

| Lado | Nunca |
|---|---|
| UI (`ui/`) | Importar código Rust nem caminho de `crates/`; ler ou gravar disco direto; abrir URL por conta própria (passa por `open_url`); guardar regra de negócio; inventar atalho fora do registro de comandos |
| Ponte (`api.ts`, `ipc-error.ts`) | Ter lógica: só `call<T>(comando, args)` tipado; engolir erro |
| app (`crates/app`) | Ter regra de negócio; devolver texto para o usuário; `unwrap`/`expect` em lock ou em dado vindo da UI; confiar em caminho ou id vindo da UI sem validar |
| core (`crates/core`) | Depender de `tauri`; conhecer UI; gravar sem `write_atomic`; devolver prosa |

## Rust nunca devolve prosa

Um erro cruza a ponte como `{ code, params? }` (`IpcError`, enum serializável com `code` em snake_case). Quem decide o texto é a UI.

O texto de cada código fica em `ui/src/textos.json` (`errors.<code>`), exibido por `errorMessage(err)` de `texto.ts`; nunca monte frase de erro no Rust.

Mensagem técnica para log (com caminho do arquivo, por exemplo) pode existir no `Display` do erro do core, mas **não** sai pela ponte como texto da interface.

## O que pode atravessar a ponte

| Direção | Mecanismo | Regra |
|---|---|---|
| UI para Rust | `invoke` via `api.ts` | Tipos escritos à mão; argumento tratado como entrada do usuário |
| Rust para UI (resposta) | `IpcResult<T>` | Sucesso serializável ou `IpcError` |
| Rust para UI (aviso) | evento (`emit`) | Nome em constante nos dois lados; payload tipado |
| Plugin direto da UI | `@tauri-apps/plugin-*` | Só com permissão em `capabilities/`; plugin chamado só pelo Rust não precisa |

## Segredos e variáveis

Não há variável pública nem segredo no frontend. Chaves (como a de assinatura das atualizações) e o que for sensível ficam fora do repositório e fora do bundle da UI.

## Como conferir

- Quem importa o quê: `ui/src/**` só importa `@tauri-apps/*` e módulos da própria UI.
- `crates/core/Cargo.toml` não lista `tauri`.
- `grep -rn "unwrap()" crates/app/src` não pode achar lock (testes ficam de fora).
- `capabilities/*.json` lista só o que a janela chama.
