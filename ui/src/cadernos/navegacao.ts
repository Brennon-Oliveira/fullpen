import { type Camera, limitarEscala } from "./camera";
import type { Folha } from "./paginas";
import type { Caixa } from "./traco";

/**
 * Até onde a câmera vai num caderno de folhas ou de rolagem, e a vista lateral. Sem DOM.
 *
 * Na vista lateral a tinta continua onde foi gravada, com as folhas em coluna. O que muda é o
 * desenho: a câmera é a da folha da vez, e cada vizinha é pintada com a câmera deslocada por
 * `vizinha`. Trocar a folha da vez soma o mesmo deslocamento, e nada se mexe na tela.
 */

/** Px livres em volta da folha. Em cima fica a barra de ferramentas. */
export const TOPO = 68;
export const MARGEM = 16;
/** Espaço entre as folhas lado a lado, quando a tela não separa mais que isso. */
const VAO_LATERAL = 28;
/** Px puxados além do fim para nascer uma folha: rolar até o fim, sozinho, não cria. */
export const PUXAR = 160;

/** Mantém o conteúdo na tela: o que cabe fica no centro, o que não cabe para na borda. */
export function limitar(c: Camera, caixa: Caixa, w: number, h: number): Camera {
  const e = c.escala;
  const eixo = (v: number, a: number, b: number, tela: number, antes: number, depois: number) => {
    const folga = (tela - antes - depois) / e - (b - a);
    if (folga >= 0) return a - antes / e - folga / 2;
    return Math.min(b + (depois - tela) / e, Math.max(a - antes / e, v));
  };
  return {
    x: eixo(c.x, caixa[0], caixa[2], w, MARGEM, MARGEM),
    y: eixo(c.y, caixa[1], caixa[3], h, TOPO, MARGEM),
    escala: e,
  };
}

export const caixaDe = (f: Folha): Caixa => [f.x, f.y, f.x + f.largura, f.y + f.altura];

/** A folha inteira na tela. */
export function enquadrarFolha(f: Folha, w: number, h: number): Camera {
  const escala = Math.max(
    0.05,
    Math.min(Math.max(1, w - 2 * MARGEM) / f.largura, Math.max(1, h - TOPO - MARGEM) / f.altura),
  );
  return limitar({ x: 0, y: 0, escala }, caixaDe(f), w, h);
}

/** A folha que está no meio da tela, com elas em coluna. */
export function folhaNoMeio(folhas: readonly Folha[], c: Camera, h: number): number {
  const meio = c.y + h / 2 / c.escala;
  let [a, b] = [0, folhas.length - 1];
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (folhas[m].y <= meio) a = m;
    else b = m - 1;
  }
  return a;
}

/**
 * O que somar à câmera da folha `i` para ter a da vizinha `j`, na vista lateral. `larguraTela` em
 * unidades do mundo: as folhas ficam pelo menos a uma tela de distância, e só uma aparece por vez.
 */
export function vizinha(folhas: readonly Folha[], i: number, j: number, larguraTela: number): { x: number; y: number } {
  const [a, b] = [folhas[i], folhas[j]];
  const passo = Math.max((a.largura + b.largura) / 2 + VAO_LATERAL, larguraTela);
  const meioX = a.x + a.largura / 2 + Math.sign(j - i) * passo;
  return { x: b.x + b.largura / 2 - meioX, y: b.y + b.altura / 2 - (a.y + a.altura / 2) };
}

/**
 * Prende o deslocamento de um grupo de itens na vista lateral: o centro da caixa `sel` não sai da
 * folha, porque abaixo ou ao lado dela, em coluna, está a vizinha e o item pertenceria a ela.
 */
export function prenderNaFolha(sel: Caixa, dx: number, dy: number, folha: Caixa): { dx: number; dy: number } {
  const [cx, cy] = [(sel[0] + sel[2]) / 2, (sel[1] + sel[3]) / 2];
  const preso = (c: number, d: number, de: number, ate: number) => Math.min(ate, Math.max(de, c + d)) - c;
  return { dx: preso(cx, dx, folha[0], folha[2]), dy: preso(cy, dy, folha[1], folha[3]) };
}

/**
 * Onde a câmera para na folha `para` ao rolar além da borda de `de`: avançando, no começo dela;
 * voltando, no fim, para a leitura seguir de onde a outra começava. O lado que se via continua à vista.
 */
export function chegarRolando(de: Folha, para: Folha, c: Camera, lado: -1 | 1, w: number, h: number): Camera {
  const x = c.x + para.x + para.largura / 2 - (de.x + de.largura / 2);
  const y = lado < 0 ? para.y + para.altura : para.y - h / c.escala;
  return limitar({ x, y, escala: c.escala }, caixaDe(para), w, h);
}

/**
 * A câmera que mostra um trecho escrito no meio da tela, na escala em que se está, a não ser que
 * nela a letra ficasse ilegível ou maior que a tela. `c` de volta se ele já está bem à vista.
 */
export function mostrarTrecho(c: Camera, caixa: Caixa, w: number, h: number): Camera {
  const [x0, y0, x1, y1] = caixa;
  const altura = Math.max(1, y1 - y0);
  const largura = Math.max(1, x1 - x0);
  const px = altura * c.escala;
  let escala = c.escala;
  if (px < 12) escala = 28 / altura;
  if (px > h / 2 || largura * c.escala > w * 0.9) escala = Math.min(h / 4 / altura, (w * 0.6) / largura);
  escala = limitarEscala(escala);
  const dentro =
    (x0 - c.x) * escala > MARGEM &&
    (x1 - c.x) * escala < w - MARGEM &&
    (y0 - c.y) * escala > TOPO + 48 &&
    (y1 - c.y) * escala < h - 60;
  if (escala === c.escala && dentro) return c;
  return { x: (x0 + x1) / 2 - w / 2 / escala, y: (y0 + y1) / 2 - h / 2 / escala, escala };
}

/** Para que lado passar ao soltar: `fora` são os px além da borda da folha (positivo, para a próxima). */
export function ladoAoSoltar(fora: number, vx: number, w: number): -1 | 0 | 1 {
  if (fora > 1 && (vx < -0.3 || fora > w / 4)) return 1;
  if (fora < -1 && (vx > 0.3 || fora < -w / 4)) return -1;
  return 0;
}

/**
 * A roda na vista lateral vira folhas: junta o que veio até valer uma passada. Um touchpad manda
 * dezenas de eventos por gesto, e a sobra deles não pode virar outra folha.
 */
export class Roda {
  private soma = 0;
  private ultima = -Infinity;
  private virou = false;

  /** `d` em px, positivo para a próxima. */
  girar(d: number, t: number): -1 | 0 | 1 {
    const silencio = t - this.ultima > 160;
    this.ultima = t;
    if (silencio) {
      this.soma = 0;
      this.virou = false;
    }
    // o clique de uma roda de mouse vale 100 e conta sempre; o resto de um gesto, não
    if (this.virou && Math.abs(d) < 50) return 0;
    this.soma = Math.sign(d) === Math.sign(this.soma) ? this.soma + d : d;
    if (Math.abs(this.soma) < 60) return 0;
    const lado = this.soma > 0 ? 1 : -1;
    this.soma = 0;
    this.virou = true;
    return lado;
  }
}
