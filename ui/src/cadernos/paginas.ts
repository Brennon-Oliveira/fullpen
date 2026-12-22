import type { PaginaDoCaderno, Papel } from "../api";
import type { Camera } from "./camera";
import type { Caixa } from "./traco";

/** Disposição das páginas no mundo e escolha dos blocos a desenhar. Sem DOM e sem GL. */

export interface Folha {
  x: number;
  y: number;
  largura: number;
  altura: number;
  /** Sem PDF por baixo: só o papel. */
  branca?: boolean;
  /** Papel próprio; ausente, o do caderno. */
  papel?: Papel;
}

/** Unidades do mundo entre duas linhas, na tela infinita. */
export const PASSO_PAPEL: Record<Papel, number> = { liso: 1, pautado: 32, quadriculado: 24, pontilhado: 24 };
/** A folha pautada do Samsung Notes, em frações da largura (medida nas miniaturas dele). */
const PAUTA = { inicio: 44.4 / 1600, passo: 72.2 / 1600 };

/** O espaço entre as linhas de uma folha e um ponto por onde elas passam. */
export function linhasDaFolha(papel: Papel, f: Folha): { passo: number; x: number; y: number } {
  if (papel === "pautado") return { passo: f.largura * PAUTA.passo, x: f.x, y: f.y + f.largura * PAUTA.inicio };
  const passo = PASSO_PAPEL[papel];
  return { passo, x: f.x + f.largura / 2, y: f.y + passo / 2 };
}

export const LARGURA_FOLHA = 794;
/** O caderno de rolagem é uma folha só, comprida o bastante para nunca acabar. */
export const FOLHA_SEM_FIM: Folha = { x: -LARGURA_FOLHA / 2, y: 0, largura: LARGURA_FOLHA, altura: 1e8, branca: true };

export interface Bloco {
  chave: string;
  pagina: number;
  /** Recorte na página, em unidades dela. */
  x: number;
  y: number;
  largura: number;
  altura: number;
  larguraPx: number;
  alturaPx: number;
}

export const LADO = 512;
/** O mesmo de `VAO_PAGINAS` em `crates/core/src/cadernos.rs`: a tinta importada já vem no lugar. */
export const VAO_PAGINAS = 28;
/** Pixels do lado maior da imagem de base, que cobre a página inteira. */
const BASE_PX = 640;
const NIVEL_MAX = 16;

/** Páginas em coluna, centradas em x = 0. */
export function dispor(
  paginas: readonly { largura: number; altura: number; branca?: boolean; papel?: Papel }[],
): Folha[] {
  let y = 0;
  return paginas.map((p) => {
    const f: Folha = { x: -p.largura / 2, y, largura: p.largura, altura: p.altura };
    if (p.branca) f.branca = true;
    if (p.papel) f.papel = p.papel;
    y += p.altura + VAO_PAGINAS;
    return f;
  });
}

/** Uma folha excluída: o lugar dela (a partir de 0) e a lista como era, para trazê-la de volta. */
export interface TrocaDeFolha {
  indice: number;
  antes: readonly PaginaDoCaderno[];
}

/** Escreve em cada página de PDF de onde ela vem: sem isso vale o número da folha, que vai mudar. */
export function comFontes(paginas: readonly PaginaDoCaderno[]): PaginaDoCaderno[] {
  return paginas.map((p, pagina) => (p.branca || p.fonte ? p : { ...p, fonte: { arquivo: 0, pagina } }));
}

/** A lista sem uma folha. Nunca fica vazia: no lugar da única entra uma em branco. */
export function semFolha(paginas: readonly PaginaDoCaderno[], indice: number): PaginaDoCaderno[] {
  const ficam = comFontes(paginas).filter((_, i) => i !== indice);
  if (ficam.length) return ficam;
  const { largura, altura, papel } = paginas[0];
  return [{ largura, altura, branca: true, ...(papel && { papel }) }];
}

/** A lista com a folha de volta. As vazias que sumiram antes dela voltam junto, para o lugar bater. */
export function comFolha(paginas: readonly PaginaDoCaderno[], { indice, antes }: TrocaDeFolha): PaginaDoCaderno[] {
  const base = [...comFontes(paginas), ...antes.slice(paginas.length, indice)];
  return [...base.slice(0, indice), antes[indice], ...base.slice(indice)];
}

/** De que lado da folha está a caixa: antes (-1), nela (0) ou depois (1). O vão se divide ao meio. */
export function ladoDaFolha(folhas: readonly Folha[], indice: number, [, y0, , y1]: Caixa): -1 | 0 | 1 {
  const f = folhas[indice];
  const meio = (y0 + y1) / 2;
  if (indice > 0 && meio < f.y - VAO_PAGINAS / 2) return -1;
  return indice < folhas.length - 1 && meio >= f.y + f.altura + VAO_PAGINAS / 2 ? 1 : 0;
}

/** Densidade dos blocos: potência de 2, nunca mais que 1,2 vez abaixo da tela (não se nota). */
export function nivelPara(escalaPx: number): number {
  return Math.min(NIVEL_MAX, 2 ** Math.ceil(Math.log2(escalaPx / 1.2)));
}

export function blocoBase(pagina: number, f: Folha): Bloco {
  const d = BASE_PX / Math.max(f.largura, f.altura);
  return {
    chave: `${pagina}/base`,
    pagina,
    x: 0,
    y: 0,
    largura: f.largura,
    altura: f.altura,
    larguraPx: Math.max(1, Math.round(f.largura * d)),
    alturaPx: Math.max(1, Math.round(f.altura * d)),
  };
}

/** Índices das páginas que aparecem na janela (as folhas estão em ordem de y). */
export function visiveis(folhas: readonly Folha[], c: Camera, w: number, h: number): number[] {
  const [x1, y1] = [c.x + w / c.escala, c.y + h / c.escala];
  const out: number[] = [];
  let [a, b] = [0, folhas.length];
  while (a < b) {
    const m = (a + b) >> 1;
    if (folhas[m].y + folhas[m].altura < c.y) a = m + 1;
    else b = m;
  }
  for (let i = a; i < folhas.length && folhas[i].y <= y1; i++)
    if (folhas[i].x <= x1 && folhas[i].x + folhas[i].largura >= c.x) out.push(i);
  return out;
}

/** Blocos nítidos da página visíveis na janela, do centro da tela para fora. */
export function blocosDe(pagina: number, f: Folha, c: Camera, w: number, h: number, dpr: number): Bloco[] {
  const nivel = nivelPara(c.escala * dpr);
  // a base já basta quando é tão densa quanto o bloco seria
  if (BASE_PX / Math.max(f.largura, f.altura) >= nivel) return [];
  const lado = LADO / nivel;
  const colunas = Math.ceil(f.largura / lado);
  const linhas = Math.ceil(f.altura / lado);
  const i0 = Math.max(0, Math.floor((c.x - f.x) / lado));
  const j0 = Math.max(0, Math.floor((c.y - f.y) / lado));
  const i1 = Math.min(colunas - 1, Math.floor((c.x + w / c.escala - f.x) / lado));
  const j1 = Math.min(linhas - 1, Math.floor((c.y + h / c.escala - f.y) / lado));
  const [cx, cy] = [c.x + w / 2 / c.escala - f.x, c.y + h / 2 / c.escala - f.y];
  const out: (Bloco & { d: number })[] = [];
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const x = i * lado;
      const y = j * lado;
      const largura = Math.min(lado, f.largura - x);
      const altura = Math.min(lado, f.altura - y);
      if (largura <= 0 || altura <= 0) continue;
      out.push({
        chave: `${pagina}/${nivel}/${i}/${j}`,
        pagina,
        x,
        y,
        largura,
        altura,
        larguraPx: Math.max(1, Math.round(largura * nivel)),
        alturaPx: Math.max(1, Math.round(altura * nivel)),
        d: Math.hypot(x + largura / 2 - cx, y + altura / 2 - cy),
      });
    }
  return out.sort((a, b) => a.d - b.d).map(({ d: _, ...b }) => b);
}
