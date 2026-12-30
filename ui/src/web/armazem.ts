import type { Texto } from "../api";
import { codificarLote, decodificarTracos, type Traco } from "../cadernos/traco";

/** Uma nota guardada no navegador (IndexedDB): os traços no mesmo formato binário do app. */
export interface Nota {
  id: string;
  titulo: string;
  criadoEm: number;
  alteradoEm: number;
  papel: string;
  cor: string;
  tracos: Traco[];
  textos: Texto[];
}

/** O que a lista mostra, sem carregar os traços. */
export interface Resumo {
  id: string;
  titulo: string;
  criadoEm: number;
  alteradoEm: number;
  miniatura: Blob | null;
}

interface Registro extends Omit<Nota, "tracos"> {
  tracos: Uint8Array;
  miniatura: Blob | null;
}

const BANCO = "fullpen-web";
const NOTAS = "notas";
/** A versão 1 do banco guardava uma folha só, em `folha`/`atual`. */
const LEGADO = "folha";
/** O lote do formato do app começa com 16 bytes de id de caderno e 5 do cabeçalho do registro. */
const PREFIXO = 16 + 5;

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, falha) => {
    const r = indexedDB.open(BANCO, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(LEGADO)) db.createObjectStore(LEGADO);
      if (!db.objectStoreNames.contains(NOTAS)) db.createObjectStore(NOTAS, { keyPath: "id" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => falha(r.error);
  });
}

async function com<T>(loja: string, modo: IDBTransactionMode, fn: (l: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try {
    return await new Promise<T>((ok, falha) => {
      const r = fn(db.transaction(loja, modo).objectStore(loja));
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

const decodificar = (b: Uint8Array): Traco[] =>
  decodificarTracos(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);

export async function guardar(n: Nota, miniatura: Blob | null): Promise<void> {
  const r: Registro = { ...n, tracos: codificar(n.tracos), miniatura };
  await com(NOTAS, "readwrite", (l) => l.put(r));
}

export async function ler(id: string): Promise<Nota | null> {
  try {
    const r = (await com(NOTAS, "readonly", (l) => l.get(id))) as Registro | undefined;
    if (!r) return null;
    const { miniatura: _, ...resto } = r;
    return { ...resto, tracos: decodificar(r.tracos) };
  } catch {
    return null; // sem IndexedDB (aba anônima em alguns navegadores): segue sem guardar
  }
}

export async function listar(): Promise<Resumo[]> {
  try {
    const todos = (await com(NOTAS, "readonly", (l) => l.getAll())) as Registro[];
    return todos
      .map(({ id, titulo, criadoEm, alteradoEm, miniatura }) => ({ id, titulo, criadoEm, alteradoEm, miniatura }))
      .sort((a, b) => b.alteradoEm - a.alteradoEm);
  } catch {
    return [];
  }
}

export async function excluir(id: string): Promise<void> {
  await com(NOTAS, "readwrite", (l) => l.delete(id));
}

/** Renomeia sem mexer no resto (nem na data de alteração). */
export async function renomear(id: string, titulo: string): Promise<void> {
  const r = (await com(NOTAS, "readonly", (l) => l.get(id))) as Registro | undefined;
  if (r) await com(NOTAS, "readwrite", (l) => l.put({ ...r, titulo }));
}

/**
 * O desenho da primeira versão da web (uma folha só) vira a primeira nota da lista, uma vez só:
 * nada que a pessoa já tinha escrito se perde.
 */
export async function migrarLegado(): Promise<void> {
  try {
    const d = (await com(LEGADO, "readonly", (l) => l.get("atual"))) as
      | { tracos: Uint8Array; textos: Texto[]; papel?: string; cor?: string }
      | undefined;
    if (!d) return;
    const agora = Date.now();
    const n: Nota = {
      id: crypto.randomUUID(),
      titulo: "Folha anterior",
      criadoEm: agora,
      alteradoEm: agora,
      papel: d.papel ?? "pontilhado",
      cor: d.cor ?? "tema",
      tracos: decodificar(d.tracos),
      textos: d.textos ?? [],
    };
    if (n.tracos.length + n.textos.length > 0) await guardar(n, null);
    await com(LEGADO, "readwrite", (l) => l.delete("atual"));
  } catch {
    /* sem banco: nada a migrar */
  }
}
