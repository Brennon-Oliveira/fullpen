# Ponte IPC e erros

Padrão canônico para chamar o Rust a partir da UI e para falhar com informação estruturada.

## Rust (`crates/app`)

```rust
// error.rs
#[derive(Debug, serde::Serialize)]
#[serde(tag = "code", content = "params", rename_all = "snake_case")]
pub enum IpcError {
    Io { path: String, detail: String },
    Invalid { detail: String },
    NotFound { what: String },
    LockPoisoned,
    UnsupportedScheme { scheme: String },
}
pub type IpcResult<T> = Result<T, IpcError>;

// commands/tarefas.rs  (domínio neutro de exemplo)
#[tauri::command]
pub fn listar_tarefas(state: tauri::State<AppState>) -> IpcResult<Vec<Tarefa>> {
    let store = lock(&state.store)?;
    Ok(store.listar_tarefas()?)      // From<core::Error> converte
}
```

`code` é contrato: renomear quebra a UI. `params` leva dado cru (caminho, id), nunca frase; `detail` é técnico, para log.

## UI (`ui/src`)

```ts
// ipc-error.ts
export type IpcError = { code: string; params?: Record<string, unknown> };
export const isIpcError = (e: unknown): e is IpcError =>
  typeof e === "object" && e !== null && "code" in e;
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(cmd, args); }
  catch (e) { throw toIpcError(e); }   // o que não tem code vira "unknown"
}

// api.ts
export const api = {
  listarTarefas: () => call<Tarefa[]>("listar_tarefas"),
};
```

## Regras

- Um método de `api` por comando; tipos à mão espelham o Rust. Mudou o Rust, mude o tipo no mesmo commit.
- Quem chama trata `IpcError`; erro desconhecido vira `unknown`, nunca some.
- Exibição: `errorMessage(err)` de `texto.ts`, com o texto em `textos.json` (`errors.<code>`).
- Evento (`emit`): nome em constante nos dois lados, payload tipado, sem frase.
