/**
 * O traço e o seu formato binário (o contrato com `crates/core/src/tinta.rs`).
 *
 * Os pontos são relativos à origem do traço, que é `number` (64 bits): na tela infinita um ponto
 * absoluto em 32 bits perderia precisão longe do centro, e a letra ficaria trêmula.
 */

/** Valores por ponto em `pts`: x, y, raio, opacidade, tempo (ms desde o começo do traço). */
export const POR_PONTO = 5;
const CABECALHO = 40;

export type Caneta = "tinteiro" | "esfera" | "lapis" | "marca";
const CANETAS: readonly Caneta[] = ["tinteiro", "esfera", "lapis", "marca"];

/** Retângulo no mundo: x0, y0, x1, y1. */
export type Caixa = readonly [number, number, number, number];

export interface Traco {
  /** Única no caderno e também a ordem de desenho. */
  readonly id: number;
  readonly caneta: Caneta;
  /** 0xRRGGBB. */
  readonly cor: number;
  readonly largura: number;
  readonly ox: number;
  readonly oy: number;
  readonly pts: Float32Array;
  /** Já com a espessura. */
  readonly caixa: Caixa;
}

export function caixaDe(ox: number, oy: number, pts: Float32Array): Caixa {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += POR_PONTO) {
    const r = pts[i + 2];
    x0 = Math.min(x0, pts[i] - r);
    y0 = Math.min(y0, pts[i + 1] - r);
    x1 = Math.max(x1, pts[i] + r);
    y1 = Math.max(y1, pts[i + 1] + r);
  }
  return [ox + x0, oy + y0, ox + x1, oy + y1];
}

export const cruzam = (a: Caixa, b: Caixa) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** A menor caixa que contém todas, ou `null` sem nenhuma. */
export function unirCaixas(caixas: Iterable<Caixa>): Caixa | null {
  let u: [number, number, number, number] | null = null;
  for (const c of caixas) {
    if (!u) u = [...c];
    else u = [Math.min(u[0], c[0]), Math.min(u[1], c[1]), Math.max(u[2], c[2]), Math.max(u[3], c[3])];
  }
  return u;
}

export function deslocar(t: Traco, dx: number, dy: number, id = t.id): Traco {
  const [a, b, c, d] = t.caixa;
  return { ...t, id, ox: t.ox + dx, oy: t.oy + dy, caixa: [a + dx, b + dy, c + dx, d + dy] };
}

/** Distância ao quadrado de um ponto ao segmento a-b. */
function dist2Segmento(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const u = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return (px - ax - u * dx) ** 2 + (py - ay - u * dy) ** 2;
}

function segmentosCruzam(p: number[], q: number[], a: number[], b: number[]): boolean {
  const lado = (o: number[], u: number[], v: number[]) => (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]);
  return lado(a, b, p) > 0 !== lado(a, b, q) > 0 && lado(p, q, a) > 0 !== lado(p, q, b) > 0;
}

/** O movimento da borracha de `p` a `q` (mundo), com raio `r`, encosta no traço? */
export function toca(t: Traco, px: number, py: number, qx: number, qy: number, r: number): boolean {
  const varrido: Caixa = [Math.min(px, qx) - r, Math.min(py, qy) - r, Math.max(px, qx) + r, Math.max(py, qy) + r];
  if (!cruzam(t.caixa, varrido)) return false;
  const p = [px - t.ox, py - t.oy];
  const q = [qx - t.ox, qy - t.oy];
  const { pts } = t;
  for (let i = 0; i < pts.length; i += POR_PONTO) {
    const j = Math.min(i + POR_PONTO, pts.length - POR_PONTO);
    const a = [pts[i], pts[i + 1]];
    const b = [pts[j], pts[j + 1]];
    const alcance = (r + Math.max(pts[i + 2], pts[j + 2])) ** 2;
    if (
      dist2Segmento(p[0], p[1], a[0], a[1], b[0], b[1]) <= alcance ||
      dist2Segmento(q[0], q[1], a[0], a[1], b[0], b[1]) <= alcance ||
      dist2Segmento(a[0], a[1], p[0], p[1], q[0], q[1]) <= alcance ||
      segmentosCruzam(p, q, a, b)
    )
      return true;
  }
  return false;
}

/** `laco`: x, y alternados, no mundo. */
export function pontoNoLaco(x: number, y: number, laco: readonly number[]): boolean {
  let par = false;
  for (let a = 0, b = laco.length - 2; a < laco.length; b = a, a += 2) {
    const ya = laco[a + 1];
    const yb = laco[b + 1];
    if (ya > y !== yb > y && x < ((laco[b] - laco[a]) * (y - ya)) / (yb - ya) + laco[a]) par = !par;
  }
  return par;
}

/** A maior parte do traço está dentro do laço? */
export function dentroDoLaco(t: Traco, laco: readonly number[]): boolean {
  const n = t.pts.length / POR_PONTO;
  let dentro = 0;
  for (let i = 0; i < n; i++) {
    const x = t.ox + t.pts[i * POR_PONTO];
    const y = t.oy + t.pts[i * POR_PONTO + 1];
    if (pontoNoLaco(x, y, laco)) dentro++;
  }
  return dentro * 2 > n;
}

const tamanho = (t: Traco) => CABECALHO + t.pts.length * 4;

/**
 * Lote para `tinta_gravar`: a id do caderno (16 bytes), depois os traços gravados e as ids
 * removidas, cada grupo como `tipo u8 | tamanho u32 | corpo`.
 */
export function codificarLote(caderno: string, gravar: readonly Traco[], remover: readonly number[]): Uint8Array {
  const corpo = gravar.reduce((s, t) => s + tamanho(t), 0);
  const total = 16 + (corpo ? 5 + corpo : 0) + (remover.length ? 5 + remover.length * 4 : 0);
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  idParaBytes(caderno, out);
  let p = 16;
  if (corpo) {
    v.setUint8(p, 1);
    v.setUint32(p + 1, corpo, true);
    p += 5;
    for (const t of gravar) {
      v.setUint32(p, t.id, true);
      v.setUint8(p + 4, CANETAS.indexOf(t.caneta));
      v.setUint32(p + 8, t.cor, true);
      v.setFloat32(p + 12, t.largura, true);
      v.setFloat64(p + 16, t.ox, true);
      v.setFloat64(p + 24, t.oy, true);
      v.setUint32(p + 32, t.pts.length / POR_PONTO, true);
      out.set(new Uint8Array(t.pts.buffer, t.pts.byteOffset, t.pts.byteLength), p + CABECALHO);
      p += tamanho(t);
    }
  }
  if (remover.length) {
    v.setUint8(p, 2);
    v.setUint32(p + 1, remover.length * 4, true);
    p += 5;
    for (const id of remover) {
      v.setUint32(p, id, true);
      p += 4;
    }
  }
  return out;
}

/** A id (UUID em texto) nos 16 primeiros bytes de `out`. */
export function idParaBytes(id: string, out: Uint8Array): void {
  const hex = id.replaceAll("-", "");
  for (let i = 0; i < 16; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
}

/** Os traços devolvidos por `tinta_ler`, na ordem de desenho. */
export function decodificarTracos(dados: ArrayBuffer): Traco[] {
  const v = new DataView(dados);
  const out: Traco[] = [];
  let p = 0;
  while (p + CABECALHO <= dados.byteLength) {
    const n = v.getUint32(p + 32, true) * POR_PONTO;
    const ox = v.getFloat64(p + 16, true);
    const oy = v.getFloat64(p + 24, true);
    const pts = new Float32Array(dados.slice(p + CABECALHO, p + CABECALHO + n * 4));
    out.push({
      id: v.getUint32(p, true),
      caneta: CANETAS[v.getUint8(p + 4)] ?? "esfera",
      cor: v.getUint32(p + 8, true),
      largura: v.getFloat32(p + 12, true),
      ox,
      oy,
      pts,
      caixa: caixaDe(ox, oy, pts),
    });
    p += CABECALHO + n * 4;
  }
  return out;
}
