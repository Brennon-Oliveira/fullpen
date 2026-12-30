/**
 * Onde a barra de ferramentas fica sobre a folha e o que ela mostra. Só contas e validação, sem
 * DOM: a barra (`barra.ts`) desenha, e o que vem do disco nunca é confiado (`lerLayout`).
 */

export const MODOS = ["baixo", "cima", "esquerda", "direita", "flutuante"] as const;
export type Modo = (typeof MODOS)[number];

export interface Layout {
  modo: Modo;
  /** Canto de cima à esquerda, em px da área da folha; só vale no modo flutuante. */
  x: number;
  y: number;
  /** Ids de itens escondidos (`ITENS`), que a pessoa tirou da barra. */
  ocultos: string[];
  /** Ordem das ferramentas na barra (nomes de `FERRAMENTAS`); vazio é a ordem de fábrica. */
  ordem: string[];
}

export interface Retangulo {
  largura: number;
  altura: number;
}

/** Itens que a pessoa pode tirar da barra. "mais" fica de fora: é por ele que se volta. */
export const ITENS_FIXOS = ["formas", "cadeado", "cores", "tamanho", "favoritas", "desfazer"] as const;
export const itemDeFerramenta = (f: string) => `f:${f}`;

/** Distância da borda em que soltar a barra a encaixa nela. */
export const MARGEM_ENCAIXE = 56;

export const layoutPadrao = (movel: boolean): Layout => ({
  modo: movel ? "baixo" : "cima",
  x: 0,
  y: 0,
  ocultos: [],
  ordem: [],
});

const ehModo = (v: unknown): v is Modo => typeof v === "string" && (MODOS as readonly string[]).includes(v);
const finito = (v: unknown, padrao: number) => (typeof v === "number" && Number.isFinite(v) ? v : padrao);

/** Lê um layout gravado. Tolera lixo, campos que faltam e modos que esta versão não conhece. */
export function lerLayout(bruto: unknown, movel: boolean, validos?: ReadonlySet<string>): Layout {
  const padrao = layoutPadrao(movel);
  if (typeof bruto !== "object" || bruto === null) return padrao;
  const o = bruto as Record<string, unknown>;
  const ocultos = Array.isArray(o.ocultos)
    ? [...new Set(o.ocultos.filter((i): i is string => typeof i === "string" && (!validos || validos.has(i))))]
    : [];
  const ordem = Array.isArray(o.ordem) ? [...new Set(o.ordem.filter((i): i is string => typeof i === "string"))] : [];
  return {
    modo: ehModo(o.modo) ? o.modo : padrao.modo,
    x: finito(o.x, 0),
    y: finito(o.y, 0),
    ocultos,
    ordem,
  };
}

/** Move o item de `de` para `para`; devolve a lista nova (a antiga não muda). */
export function reordenar<T>(lista: readonly T[], de: number, para: number): T[] {
  const nova = [...lista];
  if (de < 0 || de >= nova.length || para < 0 || para >= nova.length || de === para) return nova;
  const [item] = nova.splice(de, 1);
  nova.splice(para, 0, item as T);
  return nova;
}

/**
 * Aplica a ordem escolhida à ordem de fábrica. O que a ordem não cita (ferramenta que uma versão
 * nova acrescentou) vai para o fim, na ordem de fábrica; o que ela cita e não existe mais é ignorado.
 */
export function aplicarOrdem<T extends string>(fabrica: readonly T[], ordem: readonly string[]): T[] {
  const conhecidos = new Set<string>(fabrica);
  const escolhidas = ordem.filter((i, k): i is T => conhecidos.has(i) && ordem.indexOf(i) === k);
  return [...escolhidas, ...fabrica.filter((i) => !escolhidas.includes(i))];
}

/**
 * Para onde vai a barra ao ser solta com o ponteiro em (x, y) dentro de `area`: a borda mais
 * próxima, se o ponteiro está a menos de `MARGEM_ENCAIXE` dela; senão, flutuante.
 */
export function encaixar(x: number, y: number, area: Retangulo, margem = MARGEM_ENCAIXE): Modo {
  const distancias: [Modo, number][] = [
    ["esquerda", x],
    ["direita", area.largura - x],
    ["cima", y],
    ["baixo", area.altura - y],
  ];
  distancias.sort((a, b) => a[1] - b[1]);
  const [modo, d] = distancias[0] ?? ["flutuante", Number.POSITIVE_INFINITY];
  return d <= margem ? modo : "flutuante";
}

/** Mantém a barra flutuante inteira dentro da área (sobra um pouco para o dedo achá-la). */
export function limitar(x: number, y: number, barra: Retangulo, area: Retangulo): { x: number; y: number } {
  const maxX = Math.max(0, area.largura - barra.largura);
  const maxY = Math.max(0, area.altura - barra.altura);
  return { x: Math.min(Math.max(0, x), maxX), y: Math.min(Math.max(0, y), maxY) };
}

/** Liga ou desliga um item; devolve a lista nova (a antiga não muda). */
export function alternarItem(ocultos: readonly string[], id: string, visivel: boolean): string[] {
  const sem = ocultos.filter((i) => i !== id);
  return visivel ? sem : [...sem, id];
}

export interface Caixa {
  esquerda: number;
  topo: number;
  largura: number;
  altura: number;
}

/**
 * Onde abrir um painel (as opções da ferramenta) junto de um botão da barra, em px da área da
 * folha: ao lado se a barra está numa lateral, senão abaixo do botão, ou acima quando embaixo
 * não cabe (barra no pé da tela). Sempre inteiro dentro da área.
 */
export function posicionarPainel(
  botao: Caixa,
  painel: Retangulo,
  area: Retangulo,
  modo: Modo,
  folga = 10,
  borda = 8,
): { x: number; y: number } {
  const clampX = (x: number) => Math.max(borda, Math.min(x, area.largura - painel.largura - borda));
  const clampY = (y: number) => Math.max(borda, Math.min(y, area.altura - painel.altura - borda));
  if (modo === "esquerda" || modo === "direita") {
    const x = modo === "esquerda" ? botao.esquerda + botao.largura + folga : botao.esquerda - painel.largura - folga;
    return { x: clampX(x), y: clampY(botao.topo + botao.altura / 2 - painel.altura / 2) };
  }
  const x = clampX(botao.esquerda + botao.largura / 2 - painel.largura / 2);
  const abaixo = botao.topo + botao.altura + folga;
  if (abaixo + painel.altura <= area.altura - borda) return { x, y: abaixo };
  const acima = botao.topo - folga - painel.altura;
  return { x, y: clampY(acima) };
}
