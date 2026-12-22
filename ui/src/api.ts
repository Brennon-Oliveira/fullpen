import { call } from "./ipc-error";

/**
 * Ponte com o Rust: um método por comando, tipos escritos à mão (o contrato é este arquivo e o
 * `commands/` do crate app). Regras: nenhum `invoke` fora daqui; nome do comando em snake_case
 * igual ao da função Rust; argumentos em camelCase (o Tauri converte); retorno tipado; falha
 * sempre como `IpcError` (via `call`). Tipos de dados compartilhados ficam logo acima do objeto.
 */

export const api = {
  /** Abre um endereço no navegador padrão (só esquemas permitidos pelo Rust). */
  openUrl: (url: string) => call<void>("open_url", { url }),
  /** Verdadeiro no build de desenvolvimento (ver `dev-mark.ts`). */
  isDevBuild: () => call<boolean>("is_dev_build"),

  // um método por comando novo, na mesma ordem do `generate_handler!`:
  // tarefaListar: () => call<Tarefa[]>("tarefa_listar"),
};
