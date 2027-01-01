import { readSetting, writeSetting } from "../prefs";
import { reordenar } from "./barra-layout";
import type { EstiloTexto } from "./camada-textos";
import { ehTipoForma, type TipoForma } from "./formas";
import type { Estilo } from "./pena";
import type { Caneta } from "./traco";

/** A ferramenta na mão e os ajustes de cada uma. Lembrados entre aberturas. */
export type Ferramenta = "cursor" | Caneta | "borracha" | "laco" | "texto" | "forma";
/** Na ordem da barra. */
export const FERRAMENTAS: readonly Ferramenta[] = [
  "cursor",
  "tinteiro",
  "esfera",
  "lapis",
  "marca",
  "borracha",
  "laco",
  "texto",
  "forma",
];
/** As que pegam o que já está na folha: só com elas há seleção. */
export const seleciona = (f: Ferramenta) => f === "cursor" || f === "laco";
/** As que têm o que ajustar: clicar de novo nelas abre as opções. */
export const temOpcoes = (f: Ferramenta) => !seleciona(f);
export const CORES = [0x1b1f27, 0x3b5bdb, 0xd6336c, 0x2b8a3e, 0xe8590c, 0x7048e8] as const;
export const CORES_MARCA = [0xffe066, 0xb2f2bb, 0xa5d8ff, 0xffc9de, 0xffd8a8, 0xd0bfff] as const;

/**
 * O tamanho que a pessoa vê vai de 1 a 100, e cada número é a mesma proporção maior que o anterior:
 * os finos, em que pouco muda muito, ficam com a mesma precisão dos grossos. A borracha é medida em
 * px de tela (diâmetro, igual em qualquer zoom); as canetas, em unidades do mundo.
 */
const FAIXAS: Record<Caneta | "borracha", readonly [number, number]> = {
  tinteiro: [0.6, 30],
  esfera: [0.5, 20],
  lapis: [0.6, 30],
  marca: [4, 90],
  // acima disto o cursor não cabe numa imagem (`cursor.ts`)
  borracha: [6, 120],
};
export const NIVEL_MAX = 100;
export function larguraDoNivel(f: Caneta | "borracha", nivel: number): number {
  const [min, max] = FAIXAS[f];
  return Math.round(min * (max / min) ** ((nivel - 1) / (NIVEL_MAX - 1)) * 1000) / 1000;
}
export function nivelDaLargura(f: Caneta | "borracha", largura: number): number {
  const [min, max] = FAIXAS[f];
  const n = 1 + (Math.log(largura / min) / Math.log(max / min)) * (NIVEL_MAX - 1);
  return Math.max(1, Math.min(NIVEL_MAX, Math.round(n)));
}
export const TAMANHO_TEXTO = [8, 120] as const;
export const FAVORITAS_MAX = 8;

/**
 * A cor como aparece na folha: em papel escuro, tinta escura é clareada para continuar legível. É a
 * mesma conta do shader em `pintor.ts`.
 */
export function corNaTela(cor: number, escuro: boolean): number {
  if (!escuro) return cor;
  const c = [(cor >> 16) & 255, (cor >> 8) & 255, cor & 255];
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const m = Math.max(0, Math.min(1, (0.5 - lum) * 2.6)) * 0.88;
  const [r, g, b] = c.map((v) => Math.round(v + (255 - v) * m));
  return (r << 16) | (g << 8) | b;
}

interface Escolhas {
  ferramenta: Ferramenta;
  cores: Record<Caneta, number>;
  larguras: Record<Caneta, number>;
  /** Quanto a pressão muda o traço de cada caneta (`Estilo.pressao`). */
  pressoes: Record<Caneta, number>;
  /** Quanto é preciso apertar (`comFirmeza`). É da mão da pessoa: vale para todas as canetas. */
  firmeza: number;
  favoritas: readonly Required<Estilo>[];
  /** Diâmetro, em px de tela. */
  borracha: number;
  texto: EstiloTexto;
  dedo: boolean;
  /** Só a caneta escreve e move: dedo e palma não riscam nem rolam a folha (dois dedos ainda aproximam). */
  soCaneta: boolean;
  formas: boolean;
  /** O que a ferramenta de formas desenha, e se o faz sempre proporcional (círculo, quadrado). */
  forma: TipoForma;
  proporcional: boolean;
  /** A borracha leva o traço todo, e não só o trecho por onde passa. */
  apagaInteiro: boolean;
}

const PADRAO: Escolhas = {
  ferramenta: "tinteiro",
  cores: { tinteiro: CORES[0], esfera: CORES[1], lapis: CORES[0], marca: CORES_MARCA[0] },
  larguras: { tinteiro: 3.2, esfera: 2.2, lapis: 2.6, marca: 20 },
  pressoes: { tinteiro: 50, esfera: 50, lapis: 50, marca: 50 },
  firmeza: 50,
  favoritas: [],
  borracha: 18,
  texto: { tamanho: 20, cor: CORES[0], negrito: false },
  dedo: false,
  soCaneta: false,
  formas: true,
  forma: "elipse",
  proporcional: false,
  apagaInteiro: false,
};

const CANETAS = Object.keys(PADRAO.cores) as Caneta[];
export const ehCaneta = (f: Ferramenta): f is Caneta => (CANETAS as Ferramenta[]).includes(f);
const entre = (v: unknown, min: number, max: number) => typeof v === "number" && v >= min && v <= max;
const ehEstilo = (v: unknown): boolean => {
  const e = v as Required<Estilo>;
  return CANETAS.includes(e?.caneta) && entre(e.cor, 0, 0xffffff) && e.largura > 0 && entre(e.pressao, 0, 100);
};

/** Campo a campo: o que falta (escolhas de uma versão antiga) ou não serve fica no padrão. */
export function lerEscolhas(v: unknown): Escolhas {
  const e = (typeof v === "object" && v !== null ? v : {}) as Partial<Escolhas>;
  const de = <K extends keyof Escolhas>(k: K, serve: boolean): Escolhas[K] =>
    serve ? (e[k] as Escolhas[K]) : PADRAO[k];
  const cada = (o: Record<Caneta, number> | undefined, min: number, max: number) =>
    CANETAS.every((c) => entre(o?.[c], min, max));
  const [menor, maior] = TAMANHO_TEXTO;
  return {
    ferramenta: de("ferramenta", FERRAMENTAS.includes(e.ferramenta as Ferramenta)),
    cores: de("cores", cada(e.cores, 0, 0xffffff)),
    larguras: de("larguras", cada(e.larguras, 0.1, 200)),
    pressoes: de("pressoes", cada(e.pressoes, 0, 100)),
    firmeza: de("firmeza", entre(e.firmeza, 0, 100)),
    favoritas: Array.isArray(e.favoritas) ? e.favoritas.filter(ehEstilo).slice(0, FAVORITAS_MAX) : [],
    borracha: de("borracha", entre(e.borracha, ...FAIXAS.borracha)),
    texto: de(
      "texto",
      entre(e.texto?.tamanho, menor, maior) &&
        entre(e.texto?.cor, 0, 0xffffff) &&
        typeof e.texto?.negrito === "boolean",
    ),
    dedo: de("dedo", typeof e.dedo === "boolean"),
    soCaneta: de("soCaneta", typeof e.soCaneta === "boolean"),
    formas: de("formas", typeof e.formas === "boolean"),
    forma: de("forma", ehTipoForma(e.forma)),
    proporcional: de("proporcional", typeof e.proporcional === "boolean"),
    apagaInteiro: de("apagaInteiro", typeof e.apagaInteiro === "boolean"),
  };
}

let atual: Escolhas = lerEscolhas(readSetting<unknown>("cadernos.ferramentas", {}));
let ultimaCaneta: Caneta = ehCaneta(atual.ferramenta) ? atual.ferramenta : "tinteiro";
const ouvintes = new Set<() => void>();

function mudar(novo: Partial<Escolhas>): void {
  atual = { ...atual, ...novo };
  writeSetting("cadernos.ferramentas", atual);
  for (const fn of ouvintes) fn();
}

export function aoMudarFerramenta(fn: () => void): () => void {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

export const ferramenta = () => atual.ferramenta;
export const dedoEscreve = () => atual.dedo;
export const alternarDedo = () => mudar({ dedo: !atual.dedo });
/** Rejeição de palma: ligada, só a caneta age na folha. */
export const soCaneta = () => atual.soCaneta;
export const alternarSoCaneta = () => mudar({ soCaneta: !atual.soCaneta });
/** Ajeitar retas e formas desenhadas à mão. */
export const ajeitaFormas = () => atual.formas;
export const alternarFormas = () => mudar({ formas: !atual.formas });
/** A ferramenta de formas: o que ela desenha ao arrastar e se mantém a proporção. */
export const formaEscolhida = () => atual.forma;
export const definirForma = (forma: TipoForma) => mudar({ forma });
export const formaProporcional = () => atual.proporcional;
export const alternarProporcional = () => mudar({ proporcional: !atual.proporcional });
export const apagaInteiro = () => atual.apagaInteiro;
export const alternarApagaInteiro = () => mudar({ apagaInteiro: !atual.apagaInteiro });
export const diametroDaBorracha = () => atual.borracha;
export const definirBorracha = (borracha: number) => mudar({ borracha });
export const firmeza = () => atual.firmeza;
export const definirFirmeza = (n: number) => mudar({ firmeza: n });
export const estiloTexto = () => atual.texto;
export const definirTexto = (e: Partial<EstiloTexto>) => mudar({ texto: { ...atual.texto, ...e } });

export function escolher(f: Ferramenta): void {
  if (ehCaneta(f)) ultimaCaneta = f;
  mudar({ ferramenta: f });
}

/** A caneta atual (ou a última, com outra ferramenta na mão) e os ajustes dela. */
export function estilo(): Required<Estilo> {
  const c = ultimaCaneta;
  return { caneta: c, cor: atual.cores[c], largura: atual.larguras[c], pressao: atual.pressoes[c] };
}

/** A cor em uso: a do texto, com ele na mão; senão, a da caneta. */
export const corAtual = () => (atual.ferramenta === "texto" ? atual.texto.cor : estilo().cor);
/** A ferramenta de formas usa a tinta da última caneta; mexer nela não a tira da mão. */
const mantem = () => (atual.ferramenta === "forma" ? atual.ferramenta : ultimaCaneta);
/** Escolher uma cor com a borracha, o laço ou o cursor na mão volta para a caneta. */
export function definirCor(cor: number): void {
  if (atual.ferramenta === "texto") definirTexto({ cor });
  else mudar({ cores: { ...atual.cores, [ultimaCaneta]: cor }, ferramenta: mantem() });
}
export const definirLargura = (largura: number) =>
  mudar({ larguras: { ...atual.larguras, [ultimaCaneta]: largura }, ferramenta: mantem() });
export const definirPressao = (n: number) => mudar({ pressoes: { ...atual.pressoes, [ultimaCaneta]: n } });

// ---- favoritas ----

const iguais = (a: Required<Estilo>, b: Required<Estilo>) =>
  a.caneta === b.caneta && a.cor === b.cor && a.largura === b.largura && a.pressao === b.pressao;

export const favoritas = () => atual.favoritas;
/** A favorita que é igual à caneta na mão, ou -1. */
export const favoritaNaMao = () =>
  ehCaneta(atual.ferramenta) ? atual.favoritas.findIndex((f) => iguais(f, estilo())) : -1;
export const cabeFavorita = () => atual.favoritas.length < FAVORITAS_MAX;

export function usarFavorita(f: Required<Estilo>): void {
  ultimaCaneta = f.caneta;
  mudar({
    ferramenta: f.caneta,
    cores: { ...atual.cores, [f.caneta]: f.cor },
    larguras: { ...atual.larguras, [f.caneta]: f.largura },
    pressoes: { ...atual.pressoes, [f.caneta]: f.pressao },
  });
}

/** Muda uma favorita de lugar (só entre as favoritas). */
export function moverFavorita(de: number, para: number): void {
  const nova = reordenar(atual.favoritas, de, para);
  if (nova.some((f, i) => f !== atual.favoritas[i])) mudar({ favoritas: nova });
}
export const tirarFavorita = (i: number) => mudar({ favoritas: atual.favoritas.filter((_, j) => j !== i) });

/** Guarda a caneta na mão entre as favoritas; se já está lá, tira. */
export function alternarFavorita(): void {
  const i = favoritaNaMao();
  if (i >= 0) tirarFavorita(i);
  else if (cabeFavorita()) mudar({ favoritas: [...atual.favoritas, estilo()] });
}
