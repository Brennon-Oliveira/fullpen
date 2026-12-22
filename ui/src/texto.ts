// Ponto único de texto da interface SEM o módulo de tradução: `t(chave, params)` e `errorMessage`
// leem `textos.json`. Com o módulo de tradução este arquivo é substituído por `texto.traducao.ts`
// (renomeado para `texto.ts`): a API é a mesma, então nenhum outro arquivo muda.
import { toIpcError } from "./ipc-error";
import textos from "./textos.json";

type Params = Record<string, unknown>;

function lookup(key: string): string | undefined {
  let node: unknown = textos;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** Texto da chave com `{{nome}}` trocado pelos parâmetros. Chave inexistente devolve a própria chave. */
export function t(key: string, params?: Params): string {
  const raw = lookup(key);
  if (raw === undefined) return key;
  return raw.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(params?.[name] ?? ""));
}

/** Mensagem para o usuário a partir de qualquer erro: `IpcError` vira `errors.<code>`. */
export function errorMessage(err: unknown): string {
  const e = toIpcError(err);
  const key = `errors.${e.code}`;
  return lookup(key) === undefined ? t("errors.unknown", e.params) : t(key, e.params);
}
