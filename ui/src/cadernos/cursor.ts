/**
 * O cursor sobre a folha: uma bolinha do tamanho e da cor da ponta.
 *
 * É um cursor de verdade, desenhado pelo sistema a partir de uma imagem. Um elemento da página
 * seguindo o ponteiro andaria um ou dois quadros atrás da caneta.
 */

/** Menor que isto não se acha na tela. */
const MIN = 5;
/** O navegador ignora cursor com mais de 128 px de lado. */
const MAX = 120;

export interface Ponta {
  /** px na tela. */
  diametro: number;
  /** Cores em hexadecimal. O anel destaca a ponta sobre tinta da mesma cor. */
  cor: string;
  anel: string;
  opacidade?: number;
  /** Só o contorno, na `cor`: a borracha. */
  vazada?: boolean;
}

/** Valor da propriedade CSS `cursor`. */
export function cursorDaPonta(p: Ponta): string {
  const d = Math.round(Math.min(MAX, Math.max(MIN, p.diametro)));
  const lado = d + 6 + (d % 2); // par: o centro cai num pixel inteiro
  const c = lado / 2;
  const circulo = (r: number, attrs: string) => `<circle cx="${c}" cy="${c}" r="${r}" ${attrs}/>`;
  const desenho = p.vazada
    ? circulo(d / 2, `fill="none" stroke="${p.anel}" stroke-width="3"`) +
      circulo(d / 2, `fill="none" stroke="${p.cor}" stroke-width="1.5"`)
    : circulo(d / 2 + 0.75, `fill="none" stroke="${p.anel}" stroke-width="1.5"`) +
      circulo(d / 2, `fill="${p.cor}" fill-opacity="${p.opacidade ?? 1}"`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}">${desenho}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${c} ${c}, crosshair`;
}
