import type { Texto } from "../api";
import { caixaDoTexto, textoEm } from "./textos";
import { type Caixa, dentroDoLaco, pontoNoLaco, type Traco, toca, unirCaixas } from "./traco";

/** O que o cursor e o laço pegam na folha. Sem DOM. */
export interface Selecao {
  tracos: Traco[];
  textos: Texto[];
}

export const NADA: Selecao = { tracos: [], textos: [] };

/** O que está sob a ponta, um item só, por cima dos outros. O marca-texto fica por baixo de tudo. */
export function noPonto(
  tracos: Iterable<Traco>,
  textos: Iterable<Texto>,
  x: number,
  y: number,
  folga: number,
): Selecao | null {
  let achado: Traco | null = null;
  const peso = (t: Traco) => (t.caneta === "marca" ? 0 : 2 ** 32) + t.id;
  for (const t of tracos) if ((!achado || peso(t) > peso(achado)) && toca(t, x, y, x, y, folga)) achado = t;
  if (achado && achado.caneta !== "marca") return { tracos: [achado], textos: [] };
  // a caixa do texto é cheia: ele só ganha de quem está por baixo
  const texto = textoEm(textos, x, y, folga);
  if (texto) return { tracos: [], textos: [texto] };
  return achado && { tracos: [achado], textos: [] };
}

/** O que está na área cercada: o traço pela maior parte dele, o texto pelo centro. */
export function naArea(tracos: Iterable<Traco>, textos: Iterable<Texto>, area: readonly number[]): Selecao {
  return {
    tracos: [...tracos].filter((t) => dentroDoLaco(t, area)),
    textos: [...textos].filter((t) => pontoNoLaco(t.x + t.largura / 2, t.y + t.altura / 2, area)),
  };
}

const porId = <T extends { id: number }>(a: readonly T[], b: readonly T[], tira: boolean): T[] => {
  const [ja, novos] = [a, b].map((l) => new Set(l.map((t) => t.id)));
  return [...a.filter((t) => !tira || !novos.has(t.id)), ...b.filter((t) => !ja.has(t.id))];
};
/** As duas juntas. `alterna`: o que já estava sai. */
export const somar = (a: Selecao, b: Selecao, alterna = false): Selecao => ({
  tracos: porId(a.tracos, b.tracos, alterna),
  textos: porId(a.textos, b.textos, alterna),
});

/** Vão, em alturas de letra, que ainda é a mesma linha escrita. */
const VAO = 1.5;

/** O traço de pelo menos `alturaMin` mais perto deste, até `longe`. */
function maisPerto(ts: readonly Traco[], de: Traco, alturaMin: number, longe: number): Traco | null {
  const vao = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, a0 - b1, b0 - a1);
  const [x0, y0, x1, y1] = de.caixa;
  let achado: Traco | null = null;
  let menor = longe;
  for (const t of ts) {
    const [a0, b0, a1, b1] = t.caixa;
    const d = Math.hypot(vao(x0, x1, a0, a1), vao(y0, y1, b0, b1));
    if (b1 - b0 < alturaMin || d > menor) continue;
    achado = t;
    menor = d;
  }
  return achado;
}

/** A linha escrita de que o traço faz parte: o que está ao lado dele, na mesma altura, sem um vão grande. */
export function linhaDe(tracos: Iterable<Traco>, semente: Traco): Traco[] {
  const altura = (c: Caixa) => c[3] - c[1];
  const outros = [...tracos].filter((t) => t.id !== semente.id && t.caneta !== "marca");
  const alturas = outros.map((t) => altura(t.caixa)).sort((a, b) => a - b);
  const comum = alturas[alturas.length >> 1] ?? 0;
  // um desenho ou uma moldura não é letra: vai sozinho
  if (semente.caneta === "marca" || altura(semente.caixa) > comum * 5) return [semente];
  // de um pingo ou de um traço de união não se vê a altura da linha: ela sai da letra mais perto
  const letra = Math.max(altura(semente.caixa), comum);
  const pequeno = altura(semente.caixa) < comum / 2;
  const vizinha = pequeno ? maisPerto(outros, semente, comum / 2, letra * VAO) : null;
  const linha = [vizinha ?? semente];
  let caixa: Caixa = linha[0].caixa;
  let resto = [semente, ...outros].filter((t) => t !== linha[0] && altura(t.caixa) <= letra * 3);
  for (let achou = true; achou; ) {
    achou = false;
    const ficam: Traco[] = [];
    for (const t of resto) {
      const c = t.caixa;
      const meio = (c[1] + c[3]) / 2;
      const junto = unirCaixas([caixa, c]) ?? caixa;
      const perto = c[0] - caixa[2] <= letra * VAO && caixa[0] - c[2] <= letra * VAO;
      const naAltura = meio >= caixa[1] - letra * 0.3 && meio <= caixa[3] + letra * 0.3;
      if (perto && naAltura && altura(junto) <= letra * 3) {
        linha.push(t);
        caixa = junto;
        achou = true;
      } else ficam.push(t);
    }
    resto = ficam;
  }
  return linha.includes(semente) ? linha : [semente, ...linha];
}

export const caixaDe = (s: Selecao): Caixa | null =>
  unirCaixas([...s.tracos.map((t) => t.caixa), ...s.textos.map(caixaDoTexto)]);
