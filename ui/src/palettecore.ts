/**
 * Lógica pura da paleta (Ctrl+Shift+P): o prefixo do que foi digitado decide o modo e a busca
 * aproximada ordena os resultados. Sem DOM. Os "símbolos" (`@`) e a "linha" (`:`) só têm resultado
 * quando o app fornece quem os calcula (por exemplo, o módulo de editor).
 */

export type Mode = "items" | "line" | "symbols" | "commands";

export interface Parsed {
  mode: Mode;
  /** O que filtra a lista (sem o prefixo). */
  text: string;
  /** Linha pedida (1 = primeira), no modo `:`. */
  line?: number;
  col?: number;
}

/**
 * `>` comandos, `:` linha, `@` símbolos; sem prefixo vale `defaultMode` (`items` quando o app
 * oferece uma lista própria, `commands` quando não).
 */
export function parseQuery(q: string, defaultMode: "items" | "commands" = "items"): Parsed {
  if (q.startsWith(">")) return { mode: "commands", text: q.slice(1).trim() };
  if (q.startsWith("@")) return { mode: "symbols", text: q.slice(1).trim() };
  if (q.startsWith(":")) {
    const m = /^:\s*(\d+)?(?:\s*:\s*(\d+))?/.exec(q);
    return { mode: "line", text: "", line: m?.[1] ? Number(m[1]) : undefined, col: m?.[2] ? Number(m[2]) : undefined };
  }
  return { mode: defaultMode, text: q.trim() };
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const SEP = /[\s/\\._\-:>›$[\]]/;

/** Pontuação de `q` como subsequência de `s` (maior é melhor), ou `null` se não casa. Sem acento nem maiúscula. */
export function fuzzyScore(q: string, s: string): number | null {
  const query = fold(q).replace(/\s+/g, "");
  if (!query) return 0;
  const t = fold(s);
  let score = 0;
  let from = 0;
  let prev = -2;
  for (const ch of query) {
    const at = t.indexOf(ch, from);
    if (at < 0) return null;
    score += 1;
    if (at === prev + 1) score += 3; // seguidas
    if (at === 0 || SEP.test(t.charAt(at - 1))) score += 4; // começo de palavra
    score -= Math.min(at - from, 10) * 0.1;
    prev = at;
    from = at + 1;
  }
  const sub = t.indexOf(query);
  if (sub >= 0) score += 6 + (sub === 0 ? 4 : 0); // trecho inteiro vale mais
  return score - t.length * 0.01;
}

/** Melhor pontuação entre vários campos (o primeiro, o nome, pesa mais). */
export function bestScore(q: string, fields: string[]): number | null {
  let best: number | null = null;
  fields.forEach((f, i) => {
    const s = fuzzyScore(q, f);
    if (s === null) return;
    const v = i === 0 ? s + 5 : s;
    if (best === null || v > best) best = v;
  });
  return best;
}

/** Filtra e ordena (estável: a ordem original desempata). Sem texto, devolve tudo como veio. */
export function rank<T>(items: T[], q: string, fields: (x: T) => string[]): T[] {
  if (!q.trim()) return items;
  const scored: { x: T; s: number; i: number }[] = [];
  items.forEach((x, i) => {
    const s = bestScore(q, fields(x));
    if (s !== null) scored.push({ x, s, i });
  });
  return scored.sort((a, b) => b.s - a.s || a.i - b.i).map((r) => r.x);
}

export interface PaletteSymbol {
  label: string;
  /** Posição onde o cursor vai. */
  pos: number;
  /** Texto à direita (nível, tipo). */
  meta?: string;
  /** Recuo na lista. */
  depth?: number;
}

/** Recentes: o item vai para o começo, sem repetir (compara sem maiúsculas e com `/` no lugar de `\`), limitado. */
export function pushRecent(list: string[], item: string, max = 50): string[] {
  const key = (p: string) => p.toLowerCase().replace(/\\/g, "/");
  return [item, ...list.filter((p) => key(p) !== key(item))].slice(0, max);
}
