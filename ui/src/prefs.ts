import { PREFS_PREFIX } from "./app-info";

/**
 * Preferências da interface (tema, zoom, painéis recolhidos...) no `localStorage`, sempre com o
 * prefixo do app. Tudo é tolerante: sem storage (janela anônima, dados bloqueados) lê o padrão e
 * a escrita só não lembra. Para dado do usuário use o core (Rust), nunca isto.
 */

const full = (key: string) => `${PREFS_PREFIX}${key}`;

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(full(key));
  } catch {
    return null;
  }
}

export function readString(key: string, fallback: string): string {
  return readRaw(key) ?? fallback;
}

export function writeString(key: string, value: string): void {
  try {
    localStorage.setItem(full(key), value);
  } catch {
    /* sem storage: só não lembra */
  }
}

/**
 * Lê um valor JSON. Sem valor, JSON inválido, tipo diferente do padrão ou rejeitado por `isValid`:
 * devolve `fallback`.
 */
export function readSetting<T>(key: string, fallback: T, isValid?: (v: unknown) => v is T): T {
  const raw = readRaw(key);
  if (raw === null) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    if (isValid) return isValid(value) ? value : fallback;
    return typeof value === typeof fallback ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeSetting<T>(key: string, value: T): void {
  writeString(key, JSON.stringify(value));
}
