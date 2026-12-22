/** Câmera da tela infinita: o ponto do mundo no canto superior esquerdo e a escala (px por unidade). */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly escala: number;
}

export const ESCALA_MIN = 0.05;
export const ESCALA_MAX = 32;

export const limitarEscala = (e: number) => Math.min(ESCALA_MAX, Math.max(ESCALA_MIN, e));

/** Arrasta o conteúdo por (dx, dy) pixels. */
export const arrastar = (c: Camera, dx: number, dy: number): Camera => ({
  x: c.x - dx / c.escala,
  y: c.y - dy / c.escala,
  escala: c.escala,
});

/** Multiplica a escala mantendo parado o ponto (px, py) da tela. */
export function aproximar(c: Camera, fator: number, px: number, py: number): Camera {
  const escala = limitarEscala(c.escala * fator);
  return { x: c.x + px / c.escala - px / escala, y: c.y + py / c.escala - py / escala, escala };
}

/** Enquadra a caixa numa tela de `w` por `h` pixels, com margem e sem passar de `max`. */
export function enquadrar(
  caixa: readonly [number, number, number, number],
  w: number,
  h: number,
  margem = 40,
  max = 1,
): Camera {
  const lw = Math.max(1, caixa[2] - caixa[0]);
  const lh = Math.max(1, caixa[3] - caixa[1]);
  const escala = limitarEscala(Math.min(max, Math.max(1, w - 2 * margem) / lw, Math.max(1, h - 2 * margem) / lh));
  return { x: caixa[0] + lw / 2 - w / 2 / escala, y: caixa[1] + lh / 2 - h / 2 / escala, escala };
}
