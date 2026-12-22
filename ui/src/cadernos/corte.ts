import { type Caixa, caixaDe, cruzam, POR_PONTO, type Traco } from "./traco";

/**
 * A borracha de verdade: tira do traço só o trecho por onde passou e devolve os pedaços que sobram.
 *
 * O corte fica a `r + raio do traço` do caminho da borracha. A ponta do pedaço é redonda, com o raio
 * do traço: assim ela encosta na borda da borracha, sem invadir o que foi apagado.
 */

/** Distância do ponto ao segmento p-q. */
function distancia(x: number, y: number, px: number, py: number, qx: number, qy: number): number {
  const [dx, dy] = [qx - px, qy - py];
  const l2 = dx * dx + dy * dy;
  const u = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / l2));
  return Math.hypot(x - px - u * dx, y - py - u * dy);
}

/**
 * Onde `g` é negativa entre 0 e 1. `g` é convexa (distância a um segmento menos um raio que varia em
 * linha reta), então é um intervalo só: acha o mínimo e, de cada lado dele, o cruzamento com zero.
 */
function negativa(g: (u: number) => number): [number, number] | null {
  let [a, b] = [0, 1];
  for (let i = 0; i < 40; i++) {
    const [m, n] = [a + (b - a) / 3, b - (b - a) / 3];
    if (g(m) < g(n)) b = n;
    else a = m;
  }
  const fundo = [0, 1, (a + b) / 2].reduce((x, y) => (g(y) < g(x) ? y : x));
  if (g(fundo) >= 0) return null;
  const borda = (fora: number) => {
    if (g(fora) < 0) return fora;
    let [f, d] = [fora, fundo];
    for (let i = 0; i < 30; i++) {
      const m = (f + d) / 2;
      if (g(m) < 0) d = m;
      else f = m;
    }
    return f;
  };
  return [borda(0), borda(1)];
}

/**
 * O que sobra de `t` depois de a borracha, com raio `r`, ir de `p` a `q` (mundo). `null`: não
 * encostou. Os pedaços vêm com a id de `t`: quem grava dá as novas.
 */
export function apagarTrecho(t: Traco, px: number, py: number, qx: number, qy: number, r: number): Traco[] | null {
  const varrido: Caixa = [Math.min(px, qx) - r, Math.min(py, qy) - r, Math.max(px, qx) + r, Math.max(py, qy) + r];
  if (!cruzam(t.caixa, varrido)) return null;
  const { pts } = t;
  const n = pts.length / POR_PONTO;
  const [ax, ay, bx, by] = [px - t.ox, py - t.oy, qx - t.ox, qy - t.oy];
  const ponto = (i: number, u: number): number[] => {
    const a = i * POR_PONTO;
    const b = Math.min(i + 1, n - 1) * POR_PONTO;
    return Array.from({ length: POR_PONTO }, (_, k) => pts[a + k] + (pts[b + k] - pts[a + k]) * u);
  };
  const folga = (i: number) => (u: number) => {
    const a = i * POR_PONTO;
    const b = Math.min(i + 1, n - 1) * POR_PONTO;
    const em = (k: number) => pts[a + k] + (pts[b + k] - pts[a + k]) * u;
    return distancia(em(0), em(1), ax, ay, bx, by) - r - em(2);
  };
  if (n === 1) return folga(0)(0) < 0 ? [] : null;

  const pedacos: number[][][] = [];
  let atual: number[][] = [];
  let encostou = false;
  for (let i = 0; i < n - 1; i++) {
    const [a, b] = [i * POR_PONTO, (i + 1) * POR_PONTO];
    const alcance = r + Math.max(pts[a + 2], pts[b + 2]);
    // o segmento passa longe: nem calcula (é o caso de quase todos)
    const longe =
      Math.min(pts[a], pts[b]) > Math.max(ax, bx) + alcance ||
      Math.max(pts[a], pts[b]) < Math.min(ax, bx) - alcance ||
      Math.min(pts[a + 1], pts[b + 1]) > Math.max(ay, by) + alcance ||
      Math.max(pts[a + 1], pts[b + 1]) < Math.min(ay, by) - alcance;
    const corte = longe ? null : negativa(folga(i));
    if (!corte) {
      if (atual.length === 0) atual.push(ponto(i, 0));
      atual.push(ponto(i, 1));
      continue;
    }
    encostou = true;
    if (corte[0] > 0) {
      if (atual.length === 0) atual.push(ponto(i, 0));
      atual.push(ponto(i, corte[0]));
    }
    pedacos.push(atual);
    atual = corte[1] < 1 ? [ponto(i, corte[1]), ponto(i, 1)] : [];
  }
  if (!encostou) return null;
  pedacos.push(atual);
  return pedacos.flatMap((ps) => {
    // migalha: mais curta que a própria espessura, viraria uma bolinha solta
    let l = 0;
    for (let i = 1; i < ps.length; i++) l += Math.hypot(ps[i][0] - ps[i - 1][0], ps[i][1] - ps[i - 1][1]);
    if (ps.length < 2 || l < ps[0][2]) return [];
    const novos = new Float32Array(ps.flat());
    return [{ ...t, pts: novos, caixa: caixaDe(t.ox, t.oy, novos) }];
  });
}

/** Dá as ids aos pedaços: o maior fica com a do traço, e com ela o lugar na ordem de desenho. */
export function numerar(pedacos: readonly Traco[], novaId: () => number): Traco[] {
  const tamanho = (t: Traco) => t.caixa[2] - t.caixa[0] + t.caixa[3] - t.caixa[1];
  const maior = pedacos.reduce<Traco | null>((m, p) => (m && tamanho(m) >= tamanho(p) ? m : p), null);
  return pedacos.map((p) => (p === maior ? p : { ...p, id: novaId() }));
}
