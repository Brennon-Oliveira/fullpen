import type { Texto } from "../api";
import type { Caixa } from "./traco";

/** O texto digitado na folha: medidas e quebra de linha. Sem DOM. Quem desenha é `camada-textos.ts`. */

/** Altura da linha, em tamanhos de letra. A mesma de `.texto` em `style.css`. */
export const ENTRELINHA = 1.35;
export const LARGURA_MIN = 60;
const MARGEM_FOLHA = 24;
const LARGURA_SOLTA = 360;

export const caixaDoTexto = (t: Texto): Caixa => [t.x, t.y, t.x + t.largura, t.y + t.altura];

export const deslocarTexto = (t: Texto, dx: number, dy: number, id = t.id): Texto => ({
  ...t,
  id,
  x: t.x + dx,
  y: t.y + dy,
});

/** O que fica por cima (o mais novo) no ponto. `folga`: em unidades do mundo. */
export function textoEm(ts: Iterable<Texto>, x: number, y: number, folga: number): Texto | null {
  let achado: Texto | null = null;
  for (const t of ts) {
    const [x0, y0, x1, y1] = caixaDoTexto(t);
    if (x < x0 - folga || x > x1 + folga || y < y0 - folga || y > y1 + folga) continue;
    if (!achado || t.id > achado.id) achado = t;
  }
  return achado;
}

/** Largura de um texto que começa em `x`: até a margem da folha, ou um tanto fixo onde não há folha. */
export function larguraNova(x: number, folha: { x: number; largura: number } | undefined): number {
  if (!folha || x < folha.x || x > folha.x + folha.largura) return LARGURA_SOLTA;
  return Math.max(LARGURA_MIN, folha.x + folha.largura - MARGEM_FOLHA - x);
}

/** As linhas como o navegador as quebra: nos espaços, e dentro da palavra só se ela não couber. */
export function quebrar(texto: string, largura: number, medir: (s: string) => number): string[] {
  const linhas: string[] = [];
  for (const paragrafo of texto.split("\n")) {
    let linha = "";
    for (const pedaco of paragrafo.match(/\S+\s*|\s+/g) ?? []) {
      // o espaço do fim da linha não conta
      if (medir((linha + pedaco).trimEnd()) <= largura) {
        linha += pedaco;
        continue;
      }
      if (linha) linhas.push(linha);
      linha = "";
      for (const letra of pedaco) {
        if (linha && medir((linha + letra).trimEnd()) > largura) {
          linhas.push(linha);
          linha = "";
        }
        linha += letra;
      }
    }
    linhas.push(linha);
  }
  return linhas.map((l) => l.trimEnd());
}
