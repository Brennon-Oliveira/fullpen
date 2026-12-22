import { invoke } from "@tauri-apps/api/core";

/**
 * Erro estruturado dos comandos Rust: `code` é estável (a tradução procura `errors.<code>`) e
 * `params` leva o dado para a mensagem. O Rust nunca devolve prosa.
 */
export type IpcError = { code: string; params?: Record<string, unknown> };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function isIpcError(v: unknown): v is IpcError {
  if (!isPlainObject(v) || typeof v.code !== "string") return false;
  return v.params === undefined || isPlainObject(v.params);
}

function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e) ?? String(e);
  } catch {
    return String(e);
  }
}

/**
 * Converte qualquer rejeição em `IpcError`. Um `params` que não é objeto (variante Rust com um
 * valor só) vira `{ value }`; o que não tem `code` (texto do Tauri, erro de plugin, falha de
 * rede) vira `{ code: "unknown", params: { message } }`.
 */
export function toIpcError(e: unknown): IpcError {
  if (isIpcError(e)) return e;
  if (isPlainObject(e) && typeof e.code === "string") {
    return e.params === undefined || e.params === null
      ? { code: e.code }
      : { code: e.code, params: { value: e.params } };
  }
  return { code: "unknown", params: { message: messageOf(e) } };
}

/** `invoke` que rejeita sempre com `IpcError`. É a única porta para os comandos Rust (ver `api.ts`). */
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toIpcError(e);
  }
}
