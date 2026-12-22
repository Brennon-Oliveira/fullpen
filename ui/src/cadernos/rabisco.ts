import { type P, pontosDe } from "./formas";
import { cruzam, POR_PONTO, type Traco } from "./traco";

/**
 * Rabiscar por cima apaga. Um traço é rabisco quando vai e volta várias vezes no mesmo lugar **e**
 * cruza várias vezes o que já estava escrito. As duas condições juntas separam o gesto da escrita:
 * um "mmm" também vai e volta, mas sobre papel em branco.
 */

const DIRECOES = 12;
const VOLTAS_MIN = 4;
/** Distância entre as passadas, em relação ao comprimento delas. */
const PASSO_MAX = 0.27;
const CRUZAMENTOS_MIN = 3;
/** Quanto do traço de baixo precisa estar sob o rabisco para sair. */
const COBERTO_MIN = 0.5;

/**
 * Vai e volta várias vezes no mesmo lugar? As passadas precisam estar juntas em relação ao tamanho
 * delas: uma onda larga, ou uma palavra cursiva, também inverte muitas vezes, mas anda para o lado.
 */
export function vaiEVolta(ps: readonly P[]): boolean {
  for (let d = 0; d < DIRECOES; d++) {
    const [co, se] = [Math.cos((d * Math.PI) / DIRECOES), Math.sin((d * Math.PI) / DIRECOES)];
    const extensao = (v: number[]) => Math.max(...v) - Math.min(...v);
    const v = ps.map(([x, y]) => x * co + y * se);
    const amplitude = extensao(v);
    // só conta a volta que percorre boa parte da largura: tremor e laçada pequena não são volta
    const minimo = amplitude * 0.4;
    let [n, sentido, extremo] = [0, 0, v[0]];
    for (const x of v) {
      if (sentido === 0) {
        if (Math.abs(x - extremo) > minimo) [sentido, extremo] = [Math.sign(x - extremo), x];
      } else if ((x - extremo) * sentido > 0) extremo = x;
      else if ((extremo - x) * sentido > minimo) [n, sentido, extremo] = [n + 1, -sentido, x];
    }
    const passo = extensao(ps.map(([x, y]) => y * co - x * se)) / (n + 1);
    if (n >= VOLTAS_MIN && passo < amplitude * PASSO_MAX) return true;
  }
  return false;
}

/** Contorno convexo (cadeia monótona de Andrew). */
function casco(ps: readonly P[]): P[] {
  const o = [...ps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const meia = (lista: P[]) => {
    const h: P[] = [];
    for (const p of lista) {
      while (h.length > 1) {
        const [a, b] = [h[h.length - 2], h[h.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        h.pop();
      }
      h.push(p);
    }
    return h.slice(0, -1);
  };
  return [...meia(o), ...meia(o.reverse())];
}

const lado = (o: P, u: P, v: P) => (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]);

function cruzamentos(a: readonly P[], b: readonly P[]): number {
  let n = 0;
  for (let i = 1; i < a.length; i++)
    for (let j = 1; j < b.length; j++)
      if (
        lado(b[j - 1], b[j], a[i - 1]) > 0 !== lado(b[j - 1], b[j], a[i]) > 0 &&
        lado(a[i - 1], a[i], b[j - 1]) > 0 !== lado(a[i - 1], a[i], b[j]) > 0
      )
        n++;
  return n;
}

/** Parte do comprimento de `ps` que cai dentro do contorno convexo `c`. */
function coberto(ps: readonly P[], c: readonly P[]): number {
  const dentro = (p: P) => c.every((q, i) => lado(q, c[(i + 1) % c.length], p) >= 0);
  if (ps.length === 1) return dentro(ps[0]) ? 1 : 0;
  let [total, sob] = [0, 0];
  for (let i = 1; i < ps.length; i++) {
    const [a, b] = [ps[i - 1], ps[i]];
    // uma reta comprida tem só dois pontos: olha também o meio dela
    const partes = 8;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) / partes;
    for (let k = 0; k < partes; k++) {
      const u = (k + 0.5) / partes;
      total += l;
      if (dentro([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u])) sob += l;
    }
  }
  return total === 0 ? (dentro(ps[0]) ? 1 : 0) : sob / total;
}

/** Os traços que o rabisco apaga; vazio se ele não for um rabisco. `minimo`: menor tamanho, no mundo. */
export function apagadosPor(r: Traco, tracos: Iterable<Traco>, minimo: number): Traco[] {
  if (r.caneta === "marca" || r.pts.length < 8 * POR_PONTO) return [];
  if (Math.hypot(r.caixa[2] - r.caixa[0], r.caixa[3] - r.caixa[1]) < minimo) return [];
  const ps = pontosDe(r);
  if (!vaiEVolta(ps)) return [];
  const area = casco(ps);
  const saem: Traco[] = [];
  let n = 0;
  for (const t of tracos) {
    if (t.id === r.id || !cruzam(t.caixa, r.caixa)) continue;
    const [dx, dy] = [t.ox - r.ox, t.oy - r.oy];
    const qs = pontosDe(t).map(([x, y]) => [x + dx, y + dy] as const);
    if (coberto(qs, area) < COBERTO_MIN) continue;
    saem.push(t);
    // escrever sobre o marca-texto é o uso normal dele: sozinho, não prova que é rabisco
    if (t.caneta !== "marca") n += cruzamentos(ps, qs);
  }
  return n >= CRUZAMENTOS_MIN ? saem : [];
}
