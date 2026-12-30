import type { Texto } from "../api";
import { codificarLote, decodificarTracos, type Traco } from "../cadernos/traco";

/** O desenho guardado no navegador (IndexedDB): os traços no mesmo formato binário do app. */
export interface Guardado {
  tracos: Traco[];
  textos: Texto[];
  papel?: string;
  cor?: string;
}

const BANCO = "fullpen-web";
const LOJA = "folha";
const CHAVE = "atual";
/** O lote do formato do app começa com 16 bytes de id de caderno e 5 do cabeçalho do registro. */
const PREFIXO = 16 + 5;

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, falha) => {
    const r = indexedDB.open(BANCO, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(LOJA);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => falha(r.error);
  });
}

async function com<T>(modo: IDBTransactionMode, fn: (l: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try {
    return await new Promise<T>((ok, falha) => {
      const r = fn(db.transaction(LOJA, modo).objectStore(LOJA));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => falha(r.error);
    });
  } finally {
    db.close();
  }
}

export function codificar(tracos: readonly Traco[]): Uint8Array {
  if (tracos.length === 0) return new Uint8Array(0);
  return codificarLote("00000000-0000-0000-0000-000000000000", tracos, []).slice(PREFIXO);
}

export async function guardar(g: Guardado): Promise<void> {
  const dados = { tracos: codificar(g.tracos), textos: g.textos, papel: g.papel, cor: g.cor };
  await com("readwrite", (l) => l.put(dados, CHAVE));
}

export async function ler(): Promise<Guardado | null> {
  try {
    const d = (await com("readonly", (l) => l.get(CHAVE))) as
      | { tracos: Uint8Array; textos: Texto[]; papel?: string; cor?: string }
      | undefined;
    if (!d) return null;
    const bytes = d.tracos;
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return { tracos: decodificarTracos(buf), textos: d.textos ?? [], papel: d.papel, cor: d.cor };
  } catch {
    return null; // sem IndexedDB (aba anônima em alguns navegadores): segue sem guardar
  }
}
