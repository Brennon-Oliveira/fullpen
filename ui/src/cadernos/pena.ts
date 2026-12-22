import { type Caneta, caixaDe, POR_PONTO, type Traco } from "./traco";

/**
 * Transforma as amostras da caneta num traço liso, com espessura variável.
 *
 * 1. Filtro One Euro na posição: devagar, tira o tremor; rápido, quase não filtra, então o traço
 *    não fica para trás da ponta.
 * 2. Pressão e velocidade passam por filtros próprios: a espessura muda sem degrau.
 * 3. Curva de Catmull-Rom centrípeta entre as amostras. Um trecho só fica pronto quando chega a
 *    amostra seguinte; o último é provisório e é refeito a cada quadro (`cauda`).
 * 4. Ao terminar, a simplificação tira os pontos que não mudam o desenho.
 */

export interface Amostra {
  /** Mundo. */
  x: number;
  y: number;
  /** 0 a 1. */
  pressao: number;
  /** 0 (em pé) a 1 (deitada). */
  inclinacao: number;
  /** ms. */
  t: number;
}

export interface Estilo {
  caneta: Caneta;
  cor: number;
  largura: number;
  /** Quanto a pressão muda o traço: 0 (nada) a 100. Ausente, 50. */
  pressao?: number;
}

const entre01 = (v: number) => Math.max(0, Math.min(1, v));

/** `firmeza`: 0 (basta encostar) a 100 (é preciso apertar). Em 50 a pressão passa como veio. */
export const comFirmeza = (pressao: number, firmeza: number) => entre01(pressao) ** (2 ** ((firmeza - 50) / 40));

/**
 * O filtro One Euro (Casiez, Roussel e Vogel, 2012) em duas dimensões, em pixels e segundos. O corte
 * sai da velocidade da ponta, não da de cada eixo: numa curva, o eixo que inverte passa por zero, e
 * filtrar mais só ele puxaria a linha para dentro.
 */
class UmEuro {
  x = 0;
  y = 0;
  private dx = 0;
  private dy = 0;
  constructor(
    private readonly minimo: number,
    private readonly beta: number,
  ) {}
  filtrar(x: number, y: number, dt: number): void {
    const peso = (corte: number) => 1 / (1 + 1 / (2 * Math.PI * corte * dt));
    const d = peso(10);
    this.dx += d * ((x - this.x) / dt - this.dx);
    this.dy += d * ((y - this.y) / dt - this.dy);
    const p = peso(this.minimo + this.beta * Math.hypot(this.dx, this.dy));
    this.x += p * (x - this.x);
    this.y += p * (y - this.y);
  }
}

/** Folga da curva em relação às cordas, em pixels de quando foi escrita: some até em zoom de 10 vezes. */
const PASSO_PX = 1.2;
const TOLERANCIA_PX = 0.02;

/** Raio e opacidade de um ponto. `v`: velocidade em px/ms. */
export function ponta(e: Estilo, medida: number, inclinacao: number, v: number): { raio: number; alfa: number } {
  const meia = e.largura / 2;
  // em torno do meio, que é também o que valem o mouse e o dedo
  const livre = 0.5 + (medida - 0.5) * ((e.pressao ?? 50) / 50);
  const pressao = entre01(livre);
  switch (e.caneta) {
    case "tinteiro":
      return { raio: meia * (0.18 + 1.25 * pressao ** 0.9) * (1 - 0.3 * Math.min(1, v / 3)), alfa: 1 };
    case "esfera":
      return { raio: meia * (0.85 + 0.3 * livre), alfa: 1 };
    case "lapis": {
      // a mão segura a caneta já inclinada: só conta o que passa disso
      const deitada = Math.max(0, Math.min(1, (inclinacao - 0.45) / 0.4));
      return { raio: meia * (0.7 + 0.5 * pressao) * (1 + 4 * deitada ** 2), alfa: 0.25 + 0.7 * pressao };
    }
    case "marca":
      return { raio: meia, alfa: 1 };
  }
}

/** Vetor de floats que cresce sozinho. */
class Lista {
  dados = new Float32Array(1024);
  n = 0;
  por(x: number, y: number, r: number, a: number, t: number): void {
    if (this.n + POR_PONTO > this.dados.length) {
      const maior = new Float32Array(this.dados.length * 2);
      maior.set(this.dados);
      this.dados = maior;
    }
    this.dados.set([x, y, r, a, t], this.n);
    this.n += POR_PONTO;
  }
  ver(): Float32Array {
    return this.dados.subarray(0, this.n);
  }
}

interface No {
  x: number;
  y: number;
  r: number;
  a: number;
  t: number;
}

/** Trecho de `b` a `c` da Catmull-Rom centrípeta por a, b, c, d (sem repetir `b`). */
function curva(out: Lista, a: No, b: No, c: No, d: No, passo: number): void {
  const alcance = (p: No, q: No) => Math.max(1e-4, Math.hypot(q.x - p.x, q.y - p.y)) ** 0.5;
  const corda = Math.hypot(c.x - b.x, c.y - b.y);
  const n = Math.max(1, Math.min(32, Math.ceil(corda / passo)));
  const d1 = alcance(a, b);
  const d2 = alcance(b, c);
  const d3 = alcance(c, d);
  // tangentes da forma de Hermite equivalente
  const tangente = (p0: number, p1: number, p2: number, e: number, f: number) =>
    f * ((p1 - p0) / e - (p2 - p0) / (e + f) + (p2 - p1) / f);
  const mx1 = a === b ? c.x - b.x : tangente(a.x, b.x, c.x, d1, d2);
  const my1 = a === b ? c.y - b.y : tangente(a.y, b.y, c.y, d1, d2);
  const mx2 = c === d ? c.x - b.x : d2 * ((c.x - b.x) / d2 - (d.x - b.x) / (d2 + d3) + (d.x - c.x) / d3);
  const my2 = c === d ? c.y - b.y : d2 * ((c.y - b.y) / d2 - (d.y - b.y) / (d2 + d3) + (d.y - c.y) / d3);
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    const u2 = u * u;
    const u3 = u2 * u;
    const h1 = 2 * u3 - 3 * u2 + 1;
    const h2 = u3 - 2 * u2 + u;
    const h3 = -2 * u3 + 3 * u2;
    const h4 = u3 - u2;
    out.por(
      h1 * b.x + h2 * mx1 + h3 * c.x + h4 * mx2,
      h1 * b.y + h2 * my1 + h3 * c.y + h4 * my2,
      b.r + (c.r - b.r) * h3,
      b.a + (c.a - b.a) * u,
      b.t + (c.t - b.t) * u,
    );
  }
}

/** Douglas-Peucker em x, y e raio: tira o ponto cujo desenho muda menos que `tol`. */
export function simplificar(p: Float32Array, tol: number): Float32Array {
  const n = p.length / POR_PONTO;
  if (n < 3) return p.slice();
  const fica = new Uint8Array(n);
  fica[0] = fica[n - 1] = 1;
  const pilha: [number, number][] = [[0, n - 1]];
  for (let par = pilha.pop(); par; par = pilha.pop()) {
    const [i, j] = par;
    const a = i * POR_PONTO;
    const b = j * POR_PONTO;
    const dx = p[b] - p[a];
    const dy = p[b + 1] - p[a + 1];
    const l2 = dx * dx + dy * dy;
    let pior = tol;
    let onde = -1;
    for (let k = i + 1; k < j; k++) {
      const c = k * POR_PONTO;
      const u = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[c] - p[a]) * dx + (p[c + 1] - p[a + 1]) * dy) / l2));
      const e =
        Math.hypot(p[c] - p[a] - u * dx, p[c + 1] - p[a + 1] - u * dy) +
        Math.abs(p[c + 2] - p[a + 2] - u * (p[b + 2] - p[a + 2])) +
        // a opacidade (lápis) também conta: 0,02 de diferença não se vê
        Math.max(0, Math.abs(p[c + 3] - p[a + 3] - u * (p[b + 3] - p[a + 3])) - 0.02) * tol * 50;
      if (e > pior) {
        pior = e;
        onde = k;
      }
    }
    if (onde >= 0) {
      fica[onde] = 1;
      pilha.push([i, onde], [onde, j]);
    }
  }
  const out = new Lista();
  for (let k = 0; k < n; k++)
    if (fica[k]) {
      const c = k * POR_PONTO;
      out.por(p[c], p[c + 1], p[c + 2], p[c + 3], p[c + 4]);
    }
  return out.ver().slice();
}

export class Pena {
  readonly ox: number;
  readonly oy: number;
  private readonly fixos = new Lista();
  private readonly nos: No[] = [];
  private readonly filtro = new UmEuro(5, 0.08);
  private readonly t0: number;
  private bruta: Amostra;
  private pressao: number;
  private velocidade = 0;

  /** `escala`: a da câmera, para filtrar e subdividir em pixels e não em unidades do mundo. */
  constructor(
    readonly estilo: Estilo,
    private readonly escala: number,
    primeira: Amostra,
  ) {
    this.ox = primeira.x;
    this.oy = primeira.y;
    this.t0 = primeira.t;
    this.bruta = primeira;
    this.pressao = primeira.pressao;
    const { raio, alfa } = ponta(estilo, primeira.pressao, primeira.inclinacao, 0);
    this.nos.push({ x: 0, y: 0, r: raio, a: alfa, t: 0 });
    this.fixos.por(0, 0, raio, alfa, 0);
  }

  private no(a: Amostra, x: number, y: number): No {
    const { raio, alfa } = ponta(this.estilo, this.pressao, a.inclinacao, this.velocidade);
    return { x, y, r: raio, a: alfa, t: a.t - this.t0 };
  }

  adicionar(a: Amostra): void {
    // amostras repetidas ou fora de ordem (lotes e predições) não andam o tempo
    const dt = a.t - this.bruta.t;
    if (dt < 0) return;
    const passo = Math.max(dt, 0.5);
    const andou = Math.hypot(a.x - this.bruta.x, a.y - this.bruta.y) * this.escala;
    this.velocidade += (1 - Math.exp(-passo / 40)) * (andou / passo - this.velocidade);
    this.pressao += (1 - Math.exp(-passo / 12)) * (a.pressao - this.pressao);
    this.bruta = a;
    this.filtro.filtrar((a.x - this.ox) * this.escala, (a.y - this.oy) * this.escala, passo / 1000);
    const x = this.filtro.x / this.escala;
    const y = this.filtro.y / this.escala;
    const ultimo = this.nos[this.nos.length - 1];
    if (Math.hypot(x - ultimo.x, y - ultimo.y) * this.escala < 0.35) {
      // parado: a ponta só engorda se a pessoa apertar
      if (this.nos.length === 1) {
        const n = this.no(a, 0, 0);
        ultimo.r = this.fixos.dados[2] = Math.max(ultimo.r, n.r);
        ultimo.a = this.fixos.dados[3] = Math.max(ultimo.a, n.a);
      }
      return;
    }
    this.empurrar(this.no(a, x, y));
  }

  private empurrar(n: No): void {
    this.nos.push(n);
    const k = this.nos.length;
    if (k >= 3)
      curva(
        this.fixos,
        this.nos[k - 4] ?? this.nos[k - 3],
        this.nos[k - 3],
        this.nos[k - 2],
        n,
        PASSO_PX / this.escala,
      );
  }

  /** O que já não muda. */
  prontos(): Float32Array {
    return this.fixos.ver();
  }

  /** O trecho provisório: da última parte pronta até a ponta, mais as amostras previstas. */
  cauda(previstas: readonly Amostra[] = []): Float32Array {
    const out = new Lista();
    const k = this.nos.length;
    const fim = this.nos[k - 1];
    const n = this.no(this.bruta, this.bruta.x - this.ox, this.bruta.y - this.oy);
    if (k >= 2) curva(out, this.nos[k - 3] ?? this.nos[k - 2], this.nos[k - 2], fim, n, PASSO_PX / this.escala);
    out.por(n.x, n.y, n.r, n.a, n.t);
    for (const p of previstas) out.por(p.x - this.ox, p.y - this.oy, n.r, n.a, p.t - this.t0);
    return out.ver();
  }

  terminar(id: number): Traco {
    // o filtro deixa a linha um pouco antes de onde a caneta subiu: a cauda chega ao ponto exato
    const pronto = this.prontos();
    const cauda = this.cauda();
    const todos = new Float32Array(pronto.length + cauda.length);
    todos.set(pronto);
    todos.set(cauda, pronto.length);
    const pts = simplificar(todos, TOLERANCIA_PX / this.escala);
    const { caneta, cor, largura } = this.estilo;
    return { id, caneta, cor, largura, ox: this.ox, oy: this.oy, pts, caixa: caixaDe(this.ox, this.oy, pts) };
  }
}
