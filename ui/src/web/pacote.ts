import type { Texto } from "../api";
import type { Traco } from "../cadernos/traco";
import { codificar } from "./armazem";

/**
 * O caderno como arquivo `.fullpen`: um ZIP com as mesmas partes que o app grava (`caderno.json`,
 * `tinta`, `textos`), como descrito em `docs/architecture/sincronizacao.md`. Abre em qualquer
 * programa de ZIP. O ZIP é escrito sem compressão: a tinta já é binária e o arquivo é pequeno.
 */

const MAGICO = "FPTINTA1";
/** `cadernos::VERSAO_ATUAL` no Rust. */
const VERSAO_CADERNO = 3;
const VERSAO_TEXTOS = 1;

let tabela: Uint32Array | null = null;
export function crc32(b: Uint8Array): number {
  if (!tabela) {
    tabela = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      tabela[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const x of b) c = tabela[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** O arquivo `tinta`: cabeçalho e um registro de traços (tipo 1, tamanho, corpo, crc32). */
export function arquivoDeTinta(tracos: readonly Traco[]): Uint8Array {
  const corpo = codificar(tracos);
  const cab = new TextEncoder().encode(MAGICO);
  if (corpo.length === 0) return cab;
  const reg = new Uint8Array(5 + corpo.length + 4);
  const v = new DataView(reg.buffer);
  v.setUint8(0, 1);
  v.setUint32(1, corpo.length, true);
  reg.set(corpo, 5);
  v.setUint32(5 + corpo.length, crc32(reg.subarray(0, 5 + corpo.length)), true);
  const out = new Uint8Array(cab.length + reg.length);
  out.set(cab);
  out.set(reg, cab.length);
  return out;
}

export interface DadosDoPacote {
  id: string;
  titulo: string;
  criadoEm: number;
  papel: string;
  cor: string;
  tracos: readonly Traco[];
  textos: readonly Texto[];
}

export function partesDoCaderno(d: DadosDoPacote, agora: number): Map<string, Uint8Array> {
  const json = (o: unknown) => new TextEncoder().encode(JSON.stringify(o, null, 2));
  return new Map([
    [
      "caderno.json",
      json({
        version: VERSAO_CADERNO,
        id: d.id,
        titulo: d.titulo,
        criadoEm: d.criadoEm,
        alteradoEm: agora,
        papel: d.papel,
        tipo: "infinita",
        cor: d.cor,
      }),
    ],
    ["tinta", arquivoDeTinta(d.tracos)],
    ["textos", json({ version: VERSAO_TEXTOS, itens: d.textos })],
  ]);
}

/** ZIP sem compressão (método 0), data fixa. */
export function zip(partes: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const locais: Uint8Array[] = [];
  const centrais: Uint8Array[] = [];
  let desloc = 0;
  for (const [nome, dados] of partes) {
    const n = enc.encode(nome);
    const crc = crc32(dados);
    const l = new Uint8Array(30 + n.length);
    const lv = new DataView(l.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // nomes em UTF-8
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true); // 1980-01-01
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dados.length, true);
    lv.setUint32(22, dados.length, true);
    lv.setUint16(26, n.length, true);
    l.set(n, 30);
    const c = new Uint8Array(46 + n.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dados.length, true);
    cv.setUint32(24, dados.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, desloc, true);
    c.set(n, 46);
    locais.push(l, dados);
    centrais.push(c);
    desloc += l.length + dados.length;
  }
  const tamCentral = centrais.reduce((s, c) => s + c.length, 0);
  const fim = new Uint8Array(22);
  const fv = new DataView(fim.buffer);
  fv.setUint32(0, 0x06054b50, true);
  fv.setUint16(8, partes.size, true);
  fv.setUint16(10, partes.size, true);
  fv.setUint32(12, tamCentral, true);
  fv.setUint32(16, desloc, true);
  const out = new Uint8Array(desloc + tamCentral + 22);
  let p = 0;
  for (const b of [...locais, ...centrais, fim]) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

export const pacoteFullpen = (d: DadosDoPacote, agora = Date.now()) => zip(partesDoCaderno(d, agora));
