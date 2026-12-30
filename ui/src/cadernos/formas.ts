import { caixaDe, POR_PONTO, type Traco } from "./traco";

/**
 * Reconhece a forma que a pessoa quis desenhar: reta, triângulo, retângulo, losango, polígono de até
 * seis lados, círculo ou elipse.
 *
 * Um contorno fechado é comparado com dois modelos: a elipse de mesma área e inércia, e o polígono
 * dos cantos com os lados ajustados por mínimos quadrados. Fica o que passa mais perto do desenho; se
 * nenhum passa perto, não é forma e o traço fica como está.
 */

export type P = readonly [number, number];
export type Forma =
  | { tipo: "reta"; de: P; ate: P }
  | { tipo: "poligono"; cantos: readonly P[] }
  | { tipo: "elipse"; cx: number; cy: number; a: number; b: number; ang: number }
  /** Linha aberta que passa pelos pontos, na ordem: a seta, que volta pela ponta. Só nasce da ferramenta. */
  | { tipo: "caminho"; pontos: readonly P[] };

const GRAU = Math.PI / 180;
const AMOSTRAS = 128;
/** Distância média ao modelo, em relação à diagonal do desenho. */
const ERRO_MAX = 0.04;

const dist = (p: P, q: P) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const meio = (p: P, q: P): P => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

function comprimento(ps: readonly P[]): number {
  let l = 0;
  for (let i = 1; i < ps.length; i++) l += dist(ps[i - 1], ps[i]);
  return l;
}

/** `n` pontos igualmente espaçados: a velocidade da mão e a parada no fim deixam de pesar. */
function reamostrar(ps: readonly P[], n: number): P[] {
  const passo = comprimento(ps) / (n - 1);
  const out: P[] = [ps[0]];
  let falta = passo;
  for (let i = 1; i < ps.length; i++) {
    let a = ps[i - 1];
    for (let d = dist(a, ps[i]); d >= falta && out.length < n - 1; d = dist(a, ps[i])) {
      const u = falta / d;
      a = [a[0] + (ps[i][0] - a[0]) * u, a[1] + (ps[i][1] - a[1]) * u];
      out.push(a);
      falta = passo;
    }
    falta -= dist(a, ps[i]);
  }
  out.push(ps[ps.length - 1]);
  return out;
}

function distSegmento(p: P, a: P, b: P): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l2 = dx * dx + dy * dy;
  const u = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
}

/** Endireita a reta que ficou a menos de `graus` da horizontal ou da vertical. */
function aprumar(a: P, b: P, graus: number): [P, P] {
  const m = meio(a, b);
  const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
  const t = Math.tan(graus * GRAU);
  if (dy < dx * t)
    return [
      [a[0], m[1]],
      [b[0], m[1]],
    ];
  if (dx < dy * t)
    return [
      [m[0], a[1]],
      [m[0], b[1]],
    ];
  return [a, b];
}

/** Tira as sobras das pontas: quem fecha um contorno costuma passar do começo ou parar antes. */
function fechar(ps: readonly P[]): P[] | null {
  const borda = Math.floor(ps.length * 0.15);
  let melhor = { i: 0, j: ps.length - 1, d: Infinity };
  for (let i = 0; i < borda; i++)
    for (let j = ps.length - borda; j < ps.length; j++) {
      // na dúvida, corta menos
      const d = dist(ps[i], ps[j]) + (i + ps.length - 1 - j) * 1e-3 * dist(ps[0], ps[1]);
      if (d < melhor.d) melhor = { i, j, d };
    }
  if (melhor.d > comprimento(ps) * 0.12) return null;
  return ps.slice(melhor.i, melhor.j + 1);
}

/** A elipse com a mesma área, centro e inércia do contorno. */
function elipseDe(c: readonly P[]): Extract<Forma, { tipo: "elipse" }> | null {
  let [s, sx, sy, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < c.length; i++) {
    const [x0, y0] = c[i];
    const [x1, y1] = c[(i + 1) % c.length];
    const k = x0 * y1 - x1 * y0;
    s += k / 2;
    sx += ((x0 + x1) * k) / 6;
    sy += ((y0 + y1) * k) / 6;
    xx += ((x0 * x0 + x0 * x1 + x1 * x1) * k) / 12;
    yy += ((y0 * y0 + y0 * y1 + y1 * y1) * k) / 12;
    xy += ((x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * k) / 24;
  }
  if (s === 0) return null;
  const [cx, cy] = [sx / s, sy / s];
  const [mx, my, mxy] = [xx / s - cx * cx, yy / s - cy * cy, xy / s - cx * cy];
  const raiz = Math.hypot((mx - my) / 2, mxy);
  const menor = (mx + my) / 2 - raiz;
  if (!(menor > 0)) return null;
  return {
    tipo: "elipse",
    cx,
    cy,
    a: 2 * Math.sqrt((mx + my) / 2 + raiz),
    b: 2 * Math.sqrt(menor),
    ang: Math.atan2(2 * mxy, mx - my) / 2,
  };
}

function erroElipse(c: readonly P[], e: Extract<Forma, { tipo: "elipse" }>): number {
  const [co, se] = [Math.cos(e.ang), Math.sin(e.ang)];
  let soma = 0;
  for (const [x, y] of c) {
    const [dx, dy] = [x - e.cx, y - e.cy];
    const r = Math.hypot((dx * co + dy * se) / e.a, (dy * co - dx * se) / e.b);
    soma += r === 0 ? e.b : (Math.abs(r - 1) / r) * Math.hypot(dx, dy);
  }
  return soma / c.length;
}

/** Índices dos cantos de um contorno fechado (Douglas-Peucker a partir do ponto mais afastado). */
function cantosDe(c: readonly P[], centro: P, tol: number): number[] {
  const n = c.length;
  let ini = 0;
  for (let i = 1; i < n; i++) if (dist(c[i], centro) > dist(c[ini], centro)) ini = i;
  const em = (k: number) => c[(ini + k) % n];
  let oposto = 1;
  for (let k = 2; k < n; k++) if (dist(em(k), em(0)) > dist(em(oposto), em(0))) oposto = k;
  const fica = new Set([0, oposto]);
  const pilha: P[] = [
    [0, oposto],
    [oposto, n],
  ];
  for (let par = pilha.pop(); par; par = pilha.pop()) {
    let [pior, onde] = [tol, -1];
    for (let k = par[0] + 1; k < par[1]; k++) {
      const d = distSegmento(em(k), em(par[0]), em(par[1]));
      if (d > pior) [pior, onde] = [d, k];
    }
    if (onde >= 0) {
      fica.add(onde);
      pilha.push([par[0], onde], [onde, par[1]]);
    }
  }
  let ks = [...fica].sort((a, b) => a - b);
  // um "canto" quase reto é só ondulação do lado
  for (let mudou = true; mudou && ks.length > 3; ) {
    mudou = false;
    for (let i = 0; i < ks.length; i++) {
      const [a, b, d] = [em(ks[(i + ks.length - 1) % ks.length]), em(ks[i]), em(ks[(i + 1) % ks.length])];
      if (viradaEm(a, b, d) < 28 * GRAU) {
        ks = ks.filter((_, j) => j !== i);
        mudou = true;
        break;
      }
    }
  }
  return ks.map((k) => (ini + k) % n);
}

/** Quanto a direção muda em `b`, de 0 (reto) a π (volta). */
function viradaEm(a: P, b: P, c: P): number {
  const d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
}

/** Os cantos como cruzamento dos lados, cada lado ajustado ao seu trecho sem as pontas arredondadas. */
function refinar(c: readonly P[], ks: readonly number[], diagonal: number): P[] {
  const lados = ks.map((k, i) => {
    const n = (ks[(i + 1) % ks.length] - k + c.length) % c.length;
    const ps: P[] = [];
    for (let j = Math.floor(n * 0.15); j <= Math.ceil(n * 0.85); j++) ps.push(c[(k + j) % c.length]);
    const m: P = [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
    let [xx, yy, xy] = [0, 0, 0];
    for (const p of ps) {
      xx += (p[0] - m[0]) ** 2;
      yy += (p[1] - m[1]) ** 2;
      xy += (p[0] - m[0]) * (p[1] - m[1]);
    }
    const ang = Math.atan2(2 * xy, xx - yy) / 2;
    return { m, d: [Math.cos(ang), Math.sin(ang)] as P };
  });
  return ks.map((k, i) => {
    const p = lados[(i + lados.length - 1) % lados.length];
    const q = lados[i];
    const det = p.d[0] * q.d[1] - p.d[1] * q.d[0];
    if (Math.abs(det) < 0.2) return c[k];
    const u = ((q.m[0] - p.m[0]) * q.d[1] - (q.m[1] - p.m[1]) * q.d[0]) / det;
    const x: P = [p.m[0] + u * p.d[0], p.m[1] + u * p.d[1]];
    return dist(x, c[k]) < diagonal * 0.2 ? x : c[k];
  });
}

/** Quadriláteros viram retângulo, quadrado ou losango quando quase são; os demais só se aprumam. */
function arrumar(cantos: P[]): P[] {
  const n = cantos.length;
  const em = (i: number) => cantos[(i + n) % n];
  if (n === 4) {
    const centro: P = [cantos.reduce((s, p) => s + p[0], 0) / 4, cantos.reduce((s, p) => s + p[1], 0) / 4];
    const lados = cantos.map((p, i) => dist(p, em(i + 1)));
    if (cantos.every((p, i) => Math.abs(viradaEm(em(i - 1), p, em(i + 1)) - 90 * GRAU) < 17 * GRAU)) {
      // média das direções dos lados, em que a volta completa é 90 graus
      let [x, y] = [0, 0];
      cantos.forEach((p, i) => {
        const a = 4 * Math.atan2(em(i + 1)[1] - p[1], em(i + 1)[0] - p[0]);
        x += lados[i] * Math.cos(a);
        y += lados[i] * Math.sin(a);
      });
      let ang = Math.atan2(y, x) / 4;
      if (Math.abs(ang) < 9 * GRAU) ang = 0;
      const [co, se] = [Math.cos(ang), Math.sin(ang)];
      const media = (eixo: P) =>
        cantos.reduce((s, p) => s + Math.abs((p[0] - centro[0]) * eixo[0] + (p[1] - centro[1]) * eixo[1]), 0) / 4;
      let [w, h] = [media([co, se]), media([-se, co])];
      if (Math.max(w, h) / Math.min(w, h) < 1.12) w = h = (w + h) / 2;
      return [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
      ].map(([a, b]) => [centro[0] + a * co - b * se, centro[1] + a * se + b * co] as const);
    }
    const torta = (a: P, b: P) => {
      const g = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])) % (90 * GRAU);
      return Math.min(g, 90 * GRAU - g);
    };
    if (
      Math.max(...lados) / Math.min(...lados) < 1.3 &&
      torta(cantos[0], cantos[2]) < 12 * GRAU &&
      torta(cantos[1], cantos[3]) < 12 * GRAU
    ) {
      const deitada = Math.abs(cantos[0][0] - cantos[2][0]) > Math.abs(cantos[0][1] - cantos[2][1]);
      const [h, v] = [dist(cantos[0], cantos[2]) / 2, dist(cantos[1], cantos[3]) / 2];
      const [w, a] = deitada ? [h, v] : [v, h];
      const [x, y] = centro;
      return [
        [x - w, y],
        [x, y - a],
        [x + w, y],
        [x, y + a],
      ];
    }
  }
  const out = [...cantos];
  for (let i = 0; i < n; i++) [out[i], out[(i + 1) % n]] = aprumar(out[i], out[(i + 1) % n], 6);
  return out;
}

function retaEntre(de: P, ate: P): Forma {
  const [a, b] = aprumar(de, ate, 5);
  return { tipo: "reta", de: a, ate: b };
}

/**
 * A reta de um traço solto sem segurar. Bem mais exigente que `reconhecer`: sem a pausa, nada diz que
 * a pessoa queria uma forma, e o corte de um "t" não pode ser mexido.
 */
export function retaSolta(pontos: readonly P[], minimo: number): Forma | null {
  if (pontos.length < 2) return null;
  const [de, ate] = [pontos[0], pontos[pontos.length - 1]];
  const corda = dist(de, ate);
  if (corda < minimo || comprimento(pontos) > corda * 1.04) return null;
  return pontos.every((p) => distSegmento(p, de, ate) < corda * 0.025) ? retaEntre(de, ate) : null;
}

/** `minimo`: o menor tamanho que vale como forma, na unidade dos pontos. */
export function reconhecer(pontos: readonly P[], minimo: number): Forma | null {
  if (pontos.length < 2) return null;
  const total = comprimento(pontos);
  if (total < minimo) return null;
  const ps = reamostrar(pontos, AMOSTRAS);
  const [de, ate] = [ps[0], ps[ps.length - 1]];
  const corda = dist(de, ate);
  if (corda > minimo && total < corda * 1.12 && ps.every((p) => distSegmento(p, de, ate) < corda * 0.07))
    return retaEntre(de, ate);

  const aberto = fechar(ps);
  if (!aberto) return null;
  const c = reamostrar([...aberto, aberto[0]], AMOSTRAS).slice(0, -1);
  const xs = c.map((p) => p[0]);
  const ys = c.map((p) => p[1]);
  const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const e = elipseDe(c);
  if (diagonal < minimo || !e) return null;
  const erroE = erroElipse(c, e) / diagonal;
  const ks = cantosDe(c, [e.cx, e.cy], diagonal * 0.065);
  if (ks.length >= 3 && ks.length <= 6) {
    const cantos = refinar(c, ks, diagonal);
    const erro =
      c.reduce(
        (s, p) => s + Math.min(...cantos.map((q, i) => distSegmento(p, q, cantos[(i + 1) % cantos.length]))),
        0,
      ) /
      c.length /
      diagonal;
    // com muitos lados o polígono imita qualquer curva: só vale se for bem melhor
    if (erro < ERRO_MAX && erro < erroE * (ks.length > 4 ? 0.5 : 0.85))
      return { tipo: "poligono", cantos: arrumar(cantos) };
  }
  if (erroE > ERRO_MAX) return null;
  if (e.b / e.a > 0.84) {
    const r = Math.sqrt(e.a * e.b);
    return { ...e, a: r, b: r, ang: 0 };
  }
  const reto = Math.round(e.ang / (90 * GRAU)) * 90 * GRAU;
  return Math.abs(e.ang - reto) < 10 * GRAU ? { ...e, ang: reto } : e;
}

/** A forma já pronta acompanha a caneta que não subiu: a reta gira pela ponta, as demais crescem. */
export function ajustar(f: Forma, de: P, para: P): Forma {
  if (f.tipo === "caminho") return f;
  if (f.tipo === "reta") {
    const ate: P = [f.ate[0] + para[0] - de[0], f.ate[1] + para[1] - de[1]];
    const [dx, dy] = [Math.abs(ate[0] - f.de[0]), Math.abs(ate[1] - f.de[1])];
    const t = Math.tan(3 * GRAU);
    // o começo fica preso; só a ponta gruda na horizontal ou na vertical
    return { ...f, ate: [dx < dy * t ? f.de[0] : ate[0], dy < dx * t ? f.de[1] : ate[1]] };
  }
  const centro: P =
    f.tipo === "elipse"
      ? [f.cx, f.cy]
      : [
          f.cantos.reduce((s, p) => s + p[0], 0) / f.cantos.length,
          f.cantos.reduce((s, p) => s + p[1], 0) / f.cantos.length,
        ];
  const k = Math.max(0.1, dist(para, centro) / Math.max(1e-6, dist(de, centro)));
  if (f.tipo === "elipse") return { ...f, a: f.a * k, b: f.b * k };
  return {
    ...f,
    cantos: f.cantos.map((p) => [centro[0] + (p[0] - centro[0]) * k, centro[1] + (p[1] - centro[1]) * k] as const),
  };
}

/** Linha que passa pela forma. `tolerancia`: folga da curva em relação às cordas. */
function contorno(f: Forma, tolerancia: number): P[] {
  if (f.tipo === "elipse") {
    const n = Math.max(24, Math.min(720, Math.ceil(Math.PI / Math.acos(Math.max(0, 1 - tolerancia / f.a)))));
    const [co, se] = [Math.cos(f.ang), Math.sin(f.ang)];
    return Array.from({ length: n + 1 }, (_, i) => {
      const u = ((i % n) / n) * 2 * Math.PI;
      const [x, y] = [f.a * Math.cos(u), f.b * Math.sin(u)];
      return [f.cx + x * co - y * se, f.cy + x * se + y * co] as const;
    });
  }
  const vs = f.tipo === "reta" ? [f.de, f.ate] : f.tipo === "caminho" ? f.pontos : [...f.cantos, f.cantos[0]];
  // pontos ao longo dos lados: o laço conta pontos para saber se a forma está dentro
  const out: P[] = [vs[0]];
  for (let i = 1; i < vs.length; i++)
    for (let k = 1; k <= 8; k++)
      out.push([
        vs[i - 1][0] + ((vs[i][0] - vs[i - 1][0]) * k) / 8,
        vs[i - 1][1] + ((vs[i][1] - vs[i - 1][1]) * k) / 8,
      ]);
  return out;
}

/** O traço da forma, com a espessura e a opacidade típicas do que foi desenhado à mão. */
export function tracoDaForma(f: Forma, original: Traco, tolerancia: number): Traco {
  const tipica = (campo: number) => {
    const vs: number[] = [];
    for (let i = campo; i < original.pts.length; i += POR_PONTO) vs.push(original.pts[i]);
    return vs.sort((a, b) => a - b)[vs.length >> 1];
  };
  const [r, a] = [tipica(2), tipica(3)];
  const ps = contorno(f, tolerancia);
  const duracao = original.pts[original.pts.length - 1];
  const pts = new Float32Array(ps.length * POR_PONTO);
  ps.forEach(([x, y], i) => {
    pts.set([x, y, r, a, (duracao * i) / (ps.length - 1)], i * POR_PONTO);
  });
  return { ...original, pts, caixa: caixaDe(original.ox, original.oy, pts) };
}

/** Os pontos de um traço, relativos à origem dele. */
export function pontosDe(t: Pick<Traco, "pts">): P[] {
  const out: P[] = [];
  for (let i = 0; i < t.pts.length; i += POR_PONTO) out.push([t.pts[i], t.pts[i + 1]]);
  return out;
}

// ---- a ferramenta de formas ----

/** As formas que a ferramenta cria, na ordem do painel. */
export const TIPOS_FORMA = ["elipse", "retangulo", "triangulo", "losango", "reta", "seta"] as const;
export type TipoForma = (typeof TIPOS_FORMA)[number];
export const ehTipoForma = (v: unknown): v is TipoForma => (TIPOS_FORMA as readonly unknown[]).includes(v);

/** Abertura de cada lado da ponta da seta, em relação à haste. */
const ABERTURA_SETA = 28 * GRAU;
/** A reta da ferramenta encaixa de 15 em 15 graus quando proporcional. */
const PASSO_RETA = 15 * GRAU;

/**
 * A forma que o arrasto de `de` até `ate` desenha: as formas fechadas ocupam o retângulo entre os
 * dois pontos; a reta e a seta vão de um ao outro. `proporcional` pede círculo e quadrado (e retas
 * em ângulos redondos). Sem tamanho (os pontos coincidem), não há forma.
 */
export function formaDoArrasto(tipo: TipoForma, de: P, ate: P, proporcional: boolean): Forma | null {
  let [dx, dy] = [ate[0] - de[0], ate[1] - de[1]];
  if (tipo === "reta" || tipo === "seta") {
    let len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    if (proporcional) {
      const ang = Math.round(Math.atan2(dy, dx) / PASSO_RETA) * PASSO_RETA;
      [dx, dy] = [len * Math.cos(ang), len * Math.sin(ang)];
      len = Math.hypot(dx, dy);
    }
    const fim: P = [de[0] + dx, de[1] + dy];
    if (tipo === "reta") return { tipo: "reta", de, ate: fim };
    const ang = Math.atan2(dy, dx);
    const cabeca = len * 0.22;
    const lado = (s: number): P => [
      fim[0] - cabeca * Math.cos(ang + s * ABERTURA_SETA),
      fim[1] - cabeca * Math.sin(ang + s * ABERTURA_SETA),
    ];
    return { tipo: "caminho", pontos: [de, fim, lado(1), fim, lado(-1)] };
  }
  if (proporcional) {
    const lado = Math.max(Math.abs(dx), Math.abs(dy));
    [dx, dy] = [Math.sign(dx || 1) * lado, Math.sign(dy || 1) * lado];
  }
  if (Math.abs(dx) < 1e-6 || Math.abs(dy) < 1e-6) return null;
  const [x0, x1] = dx < 0 ? [de[0] + dx, de[0]] : [de[0], de[0] + dx];
  const [y0, y1] = dy < 0 ? [de[1] + dy, de[1]] : [de[1], de[1] + dy];
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  switch (tipo) {
    case "elipse":
      return { tipo: "elipse", cx, cy, a: (x1 - x0) / 2, b: (y1 - y0) / 2, ang: 0 };
    case "retangulo":
      return {
        tipo: "poligono",
        cantos: [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
      };
    case "triangulo":
      return {
        tipo: "poligono",
        cantos: [
          [cx, y0],
          [x1, y1],
          [x0, y1],
        ],
      };
    case "losango":
      return {
        tipo: "poligono",
        cantos: [
          [cx, y0],
          [x1, cy],
          [cx, y1],
          [x0, cy],
        ],
      };
  }
}

/**
 * Um traço-molde para a ferramenta: o traço de `tracoDaForma` leva espessura e opacidade do que
 * lhe damos, e uma forma feita pela ferramenta tem as da caneta, sem a pressão de uma mão.
 */
export function moldeDaForma(
  base: Pick<Traco, "caneta" | "cor" | "largura" | "id">,
  ox: number,
  oy: number,
  raio: number,
  alfa: number,
): Traco {
  const pts = new Float32Array([0, 0, raio, alfa, 0, 0, 0, raio, alfa, 1]);
  return { ...base, ox, oy, pts, caixa: caixaDe(ox, oy, pts) };
}
