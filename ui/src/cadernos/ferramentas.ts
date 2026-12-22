import { readSetting, writeSetting } from "../prefs";
import type { Estilo } from "./pena";
import type { Caneta } from "./traco";

/** Ferramenta escolhida, com cor e largura próprias de cada caneta. Lembradas entre aberturas. */
export type Ferramenta = Caneta | "borracha" | "laco";
export const FERRAMENTAS: readonly Ferramenta[] = ["tinteiro", "esfera", "lapis", "marca", "borracha", "laco"];
export const CORES = [0x1b1f27, 0x3b5bdb, 0xd6336c, 0x2b8a3e, 0xe8590c, 0x7048e8] as const;
export const CORES_MARCA = [0xffe066, 0xb2f2bb, 0xa5d8ff, 0xffc9de, 0xffd8a8, 0xd0bfff] as const;
export const LARGURAS: Record<Caneta, readonly [number, number, number]> = {
  tinteiro: [2, 3.2, 6],
  esfera: [1.4, 2.2, 4],
  lapis: [1.6, 2.6, 5],
  marca: [12, 20, 34],
};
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

/** Raio da borracha na tela, em px: não muda com o zoom. */
export const RAIO_BORRACHA = 9;

interface Escolhas {
  ferramenta: Ferramenta;
  cores: Record<Caneta, number>;
  larguras: Record<Caneta, number>;
  dedo: boolean;
  formas: boolean;
  /** A borracha leva o traço todo, e não só o trecho por onde passa. */
  apagaInteiro: boolean;
}

const PADRAO: Escolhas = {
  ferramenta: "tinteiro",
  cores: { tinteiro: CORES[0], esfera: CORES[1], lapis: CORES[0], marca: CORES_MARCA[0] },
  larguras: {
    tinteiro: LARGURAS.tinteiro[1],
    esfera: LARGURAS.esfera[1],
    lapis: LARGURAS.lapis[1],
    marca: LARGURAS.marca[1],
  },
  dedo: false,
  formas: true,
  apagaInteiro: false,
};

const CANETAS = Object.keys(PADRAO.cores) as Caneta[];
const valida = (v: unknown): v is Escolhas => {
  const e = v as Escolhas;
  return (
    FERRAMENTAS.includes(e?.ferramenta) &&
    typeof e.dedo === "boolean" &&
    // escolhas gravadas por versões antigas não têm estes campos
    (e.apagaInteiro === undefined || typeof e.apagaInteiro === "boolean") &&
    (e.formas === undefined || typeof e.formas === "boolean") &&
    CANETAS.every((c) => Number.isFinite(e.cores?.[c]) && e.larguras?.[c] > 0)
  );
};

let atual: Escolhas = { ...PADRAO, ...readSetting("cadernos.ferramentas", PADRAO, valida) };
let ultimaCaneta: Caneta =
  atual.ferramenta === "borracha" || atual.ferramenta === "laco" ? "tinteiro" : atual.ferramenta;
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
/** Ajeitar retas e formas desenhadas à mão. */
export const ajeitaFormas = () => atual.formas;
export const alternarFormas = () => mudar({ formas: !atual.formas });
export const apagaInteiro = () => atual.apagaInteiro;
export const alternarApagaInteiro = () => mudar({ apagaInteiro: !atual.apagaInteiro });

export function escolher(f: Ferramenta): void {
  if (f !== "borracha" && f !== "laco") ultimaCaneta = f;
  mudar({ ferramenta: f });
}

/** Cor e largura da caneta atual (ou da última, com a borracha ou o laço na mão). */
export function estilo(): Estilo {
  return { caneta: ultimaCaneta, cor: atual.cores[ultimaCaneta], largura: atual.larguras[ultimaCaneta] };
}

export const definirCor = (cor: number) =>
  mudar({ cores: { ...atual.cores, [ultimaCaneta]: cor }, ferramenta: ultimaCaneta });
export const definirLargura = (largura: number) =>
  mudar({ larguras: { ...atual.larguras, [ultimaCaneta]: largura }, ferramenta: ultimaCaneta });
