import type { Camera } from "./camera";
import { type Bloco, blocoBase, blocosDe, type Folha, visiveis } from "./paginas";
import type { Fundo, Pintor } from "./pintor";

type Buscar = (b: Bloco) => Promise<ArrayBuffer>;

/** Cada textura tem até 1 MB (512 x 512). */
const TEXTURAS_MAX = 160;
const EM_VOO_MAX = 3;
const PAPEL = [1, 1, 1] as const;
const BORDA = [0.78, 0.79, 0.82] as const;

/**
 * As folhas por baixo da tinta: as de PDF e as em branco, com o papel delas. Cada página de PDF tem
 * uma imagem de base, leve, e blocos nítidos só do que está na tela. A lista de pedidos é refeita a cada movimento: o que saiu da tela antes de
 * começar nunca é desenhado. Enquanto o bloco nítido não chega aparece o que já houver.
 */
export class CamadaPdf {
  /** Ordem de inserção = do usado há mais tempo ao mais recente. */
  private readonly texturas = new Map<string, { tex: WebGLTexture; bloco: Bloco }>();
  private fila: Bloco[] = [];
  private quer: Bloco[] = [];
  private readonly emVoo = new Set<string>();
  private readonly falhas = new Set<string>();
  private viva = true;

  constructor(
    private readonly pintor: Pintor,
    public folhas: readonly Folha[],
    private readonly buscar: Buscar,
    private readonly aoChegar: () => void,
    private readonly aoFalhar: (err: unknown) => void,
  ) {}

  /** `so`: apenas esta folha. No fim da cena, chame `pedir`. */
  pintar(c: Camera, dpr: number, w: number, h: number, fundo: Fundo, so?: number): void {
    const paginas = so === undefined ? visiveis(this.folhas, c, w, h) : [so];
    const { quer } = this;
    const aVista = new Set(paginas);
    const porPagina = new Map<number, { tex: WebGLTexture; bloco: Bloco }[]>();
    for (const item of this.texturas.values()) {
      if (!aVista.has(item.bloco.pagina)) continue;
      const lista = porPagina.get(item.bloco.pagina);
      if (lista) lista.push(item);
      else porPagina.set(item.bloco.pagina, [item]);
    }
    for (const i of paginas) {
      const f = this.folhas[i];
      const fio = 1 / c.escala;
      const borda = f.branca ? fundo.linha : BORDA;
      this.pintor.pintarRetangulo(c, dpr, [f.x - fio, f.y - fio, f.x + f.largura + fio, f.y + f.altura + fio], borda);
      if (f.branca) {
        this.pintor.pintarPapel(c, dpr, { ...fundo, papel: f.papel ?? fundo.papel }, f);
        continue;
      }
      this.pintor.pintarRetangulo(c, dpr, [f.x, f.y, f.x + f.largura, f.y + f.altura], PAPEL);
      const base = blocoBase(i, f);
      const nitidos = blocosDe(i, f, c, w, h, dpr);
      const agora = new Set([base.chave, ...nitidos.map((b) => b.chave)]);
      quer.push(base, ...nitidos);
      // do menos ao mais denso; os do nível atual por último, por cima de tudo
      const densidade = (b: Bloco) => (agora.has(b.chave) && b !== base ? 1e6 : 0) + b.larguraPx / b.largura;
      const tem = (porPagina.get(i) ?? []).sort((a, b) => densidade(a.bloco) - densidade(b.bloco));
      for (const { tex, bloco: b } of tem) {
        const [x, y] = [f.x + b.x, f.y + b.y];
        this.pintor.pintarRetangulo(c, dpr, [x, y, x + b.largura, y + b.altura], tex);
      }
    }
  }

  /** Busca o que faltou na cena que acabou de ser pintada. */
  pedir(): void {
    const quer = this.quer;
    this.quer = [];
    for (const b of quer) this.tocar(b.chave);
    // as bases primeiro: a página aparece inteira antes de ficar nítida
    this.fila = quer
      .filter((b) => !this.texturas.has(b.chave) && !this.emVoo.has(b.chave) && !this.falhas.has(b.chave))
      .sort((a, b) => Number(b.chave.endsWith("base")) - Number(a.chave.endsWith("base")));
    this.andar();
  }

  private tocar(chave: string): void {
    const v = this.texturas.get(chave);
    if (!v) return;
    this.texturas.delete(chave);
    this.texturas.set(chave, v);
  }

  private andar(): void {
    while (this.emVoo.size < EM_VOO_MAX) {
      const b = this.fila.shift();
      if (!b) return;
      this.emVoo.add(b.chave);
      void this.trazer(b);
    }
  }

  private async trazer(b: Bloco): Promise<void> {
    try {
      const dados = await this.buscar(b);
      const img = await createImageBitmap(new Blob([dados], { type: "image/bmp" }), {
        premultiplyAlpha: "none",
        colorSpaceConversion: "none",
      });
      if (this.viva) {
        this.texturas.set(b.chave, { tex: this.pintor.novaTextura(img), bloco: b });
        for (const [chave, v] of this.texturas) {
          if (this.texturas.size <= TEXTURAS_MAX) break;
          this.pintor.gl.deleteTexture(v.tex);
          this.texturas.delete(chave);
        }
        this.aoChegar();
      }
      img.close();
    } catch (err) {
      // não insiste no mesmo bloco: a base (ou o papel) continua no lugar
      if (this.viva && this.falhas.size === 0) this.aoFalhar(err);
      this.falhas.add(b.chave);
    } finally {
      this.emVoo.delete(b.chave);
      if (this.viva) this.andar();
    }
  }

  /** A página já aparece com o conteúdo dela. */
  temBase(pagina: number): boolean {
    return this.folhas[pagina]?.branca === true || this.texturas.has(`${pagina}/base`);
  }

  destruir(): void {
    this.viva = false;
    this.fila = [];
    for (const v of this.texturas.values()) this.pintor.gl.deleteTexture(v.tex);
    this.texturas.clear();
  }
}
