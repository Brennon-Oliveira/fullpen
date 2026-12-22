# Comandos IPC (`crates/app`)

O `app` adapta: valida a entrada, pega o estado, chama o `core`, devolve. Sem regra de negócio.

## Onde e como

- Um arquivo por assunto em `crates/app/src/commands/<assunto>.rs`; registro em `commands/mod.rs`. `lib.rs` expõe `run()` e `main.rs` só chama `run()`.
- Assinatura: `#[tauri::command] fn nome(state: State<AppState>, ...) -> IpcResult<T>`.
- Comando novo exige: método em `ui/src/api.ts` e teste no `core` (ou no `app`, se for adaptação pura).

## Erros

- Sempre `IpcResult<T>`. `IpcError` é enum serializável (`tag = "code"`, `content = "params"`, snake_case). Nunca `Result<_, String>`.
- Erro novo: variante nova com `code` estável (é contrato com a UI). Não renomeie `code` sem migrar a UI.
- **O Rust nunca devolve prosa**: nada de frase para o usuário em `IpcError`, em evento ou em retorno. Dado que a UI precisa para montar a frase (nome, número) vai em `params`.
- `From<core::Error>` converte erros do core; caminho do arquivo vai em `params`, nunca dentro de texto.

## Estado e locks

- Pegue lock **só** por `lock(&state.campo)?` (helper que trata envenenamento e devolve `IpcError`). Nada de `.lock().unwrap()`.
- Um `Mutex` por campo de `AppState`; construa com `AppState::new(store)`.
- Solte o lock antes de I/O demorado, de `await` e de `emit`. Se precisar de dois, respeite a ordem documentada em `state.rs`.

## Entrada vinda da UI

- Id: `parse_id`. URL: `open_url` (lista de esquemas permitidos). Caminho de arquivo: é entrada do usuário; o app só lê e grava o que o usuário abriu ou salvou.
- Nenhum `unwrap`/`expect` em dado vindo da UI.

## Permissões e CSP

- `capabilities/*.json` com o mínimo por janela. Permissão nova só para plugin que a **UI** chama; plugin chamado só pelo Rust não precisa.
- `tauri.conf.json` mantém CSP restritiva. Não use `null` nem `unsafe-eval` para resolver erro: descubra a origem bloqueada.

## Eventos

Nome de evento em constante nos dois lados (`events.rs` e `ui/src/events.ts`); payload tipado e serializável. Evento não carrega texto da interface.

## Testes

`cargo test --workspace` e `cargo clippy --workspace --all-targets -- -D warnings` verdes. Teste de comando que mexe em disco usa `Store::open(tempdir)`.

## Comandos que não podem travar o app

- **Comando que cria janela é `async`** (ou a criação vai para outra thread). No Windows, criar uma janela num comando síncrono trava o laço de eventos e **todo** `invoke` fica sem resposta. Vale também para callbacks que rodam nesse laço: atalho global, instância única, menu, bandeja (`tauri::async_runtime::spawn`). Se a janela não abrir, desfaça o que o comando já mudou na sessão.
- **Trabalho longo** (CPU ou disco) vai para `tauri::async_runtime::spawn_blocking`, com andamento (evento ou consulta) e cancelamento. Não segure a trava que as leituras usam: fotografe o estado, solte e trabalhe.
- **`u64` pela ponte perde precisão** no JavaScript acima de 2^53 (hash, carimbo em nanossegundos, id de 64 bits): envie como texto, ou compare só do lado do Rust.
- **Caminho de arquivo não vem da UI** quando já é conhecido: o comando recebe o id e resolve o caminho na sessão, recusando id sem arquivo.
