import type { Caderno, Pasta, Pastas } from "../api";

/** As contas das pastas da biblioteca. Sem DOM. `null` é sempre a raiz. */
export const SEM_PASTAS: Pastas = { itens: [], onde: {} };

const ordem = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
const porNome = (a: Pasta, b: Pasta) => ordem.compare(a.nome, b.nome);
const achar = (p: Pastas, id: string | null | undefined) => p.itens.find((x) => x.id === id);

/** As de dentro desta, por nome. A que aponta para uma pasta que não existe aparece na raiz. */
export const filhas = (p: Pastas, mae: string | null): Pasta[] =>
  p.itens.filter((x) => (achar(p, x.mae)?.id ?? null) === mae).sort(porNome);

export const pastaDe = (p: Pastas, caderno: string): string | null => achar(p, p.onde[caderno])?.id ?? null;

export const cadernosDe = (p: Pastas, cadernos: readonly Caderno[], pasta: string | null): Caderno[] =>
  cadernos.filter((c) => pastaDe(p, c.id) === pasta);

/** Da raiz até ela, inclusive. */
export function caminho(p: Pastas, id: string | null): Pasta[] {
  const out: Pasta[] = [];
  for (let x = achar(p, id); x && !out.includes(x); x = achar(p, x.mae)) out.unshift(x);
  return out;
}

export const caminhoEmTexto = (p: Pastas, id: string | null) =>
  caminho(p, id)
    .map((x) => x.nome)
    .join(" › ");

/** Para onde dá para levar: todas, na ordem da árvore, menos `fora` e o que há dentro dela. */
export function destinos(p: Pastas, fora: string | null = null): Pasta[] {
  const descer = (mae: string | null): Pasta[] =>
    filhas(p, mae)
      .filter((x) => x.id !== fora)
      .flatMap((x) => [x, ...descer(x.id)]);
  return descer(null);
}

const simples = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** As pastas com todas as palavras da consulta no nome, sem ligar para acento nem maiúscula. */
export function procurarPastas(p: Pastas, consulta: string): Pasta[] {
  const palavras = simples(consulta).split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return [];
  return p.itens.filter((x) => palavras.every((w) => simples(x.nome).includes(w))).sort(porNome);
}
