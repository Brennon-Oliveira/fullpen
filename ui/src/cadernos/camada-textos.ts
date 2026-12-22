import type { Texto } from "../api";
import type { Camera } from "./camera";
import { corNaTela } from "./ferramentas";
import { ENTRELINHA, LARGURA_MIN, quebrar } from "./textos";

export interface EstiloTexto {
  tamanho: number;
  cor: number;
  negrito: boolean;
}

export interface AvisosTextos {
  /** Enquanto se digita: grave, sem entrar no histórico. */
  rascunho(t: Texto): void;
  /** Acabou de digitar. `depois` é `null` se não sobrou texto; `antes`, se o texto é novo. */
  pronto(antes: Texto | null, depois: Texto | null): void;
}

const hex = (cor: number) => `#${cor.toString(16).padStart(6, "0")}`;
const RASCUNHO_MS = 600;

/**
 * Os textos digitados, em elementos da página sobre a tinta: o navegador já sabe quebrar linha,
 * mostrar o cursor, selecionar e corrigir. A folha os reposiciona no mesmo quadro em que se pinta.
 */
export class CamadaTextos {
  readonly el = document.createElement("div");
  private readonly itens = new Map<number, { t: Texto; escuro: boolean; el: HTMLElement }>();
  private readonly caixa = document.createElement("div");
  private readonly campo = document.createElement("textarea");
  private edicao: { antes: Texto | null; t: Texto } | null = null;
  private escuro = false;
  private camera: Camera = { x: 0, y: 0, escala: 1 };
  private relogio: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly avisos: AvisosTextos) {
    this.el.className = "textos";
    this.caixa.className = "digitando";
    this.caixa.hidden = true;
    this.campo.className = "texto";
    this.campo.rows = 1;
    const alca = document.createElement("div");
    alca.className = "alca";
    this.caixa.append(this.campo, alca);
    this.el.append(this.caixa);
    // o que acontece aqui dentro não é gesto da folha
    this.caixa.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.campo.addEventListener("input", () => {
      this.medir();
      clearTimeout(this.relogio);
      this.relogio = setTimeout(() => {
        if (this.edicao) this.avisos.rascunho(this.edicao.t);
      }, RASCUNHO_MS);
    });
    this.campo.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      this.fechar();
    });
    this.campo.addEventListener("blur", (e) => {
      // a janela perdeu o foco, ou a pessoa foi mudar cor e tamanho: ainda está digitando
      if (document.activeElement === this.campo) return;
      if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".opcoes, .barra")) return;
      this.fechar();
    });
    this.ligarAlca(alca);
  }

  private ligarAlca(alca: HTMLElement): void {
    alca.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const t = this.edicao?.t;
      if (!t) return;
      alca.setPointerCapture(e.pointerId);
      const de = { x: e.clientX, largura: t.largura };
      const andar = (m: PointerEvent) => {
        if (!this.edicao) return;
        const largura = Math.max(LARGURA_MIN, de.largura + (m.clientX - de.x) / this.camera.escala);
        this.edicao.t = { ...this.edicao.t, largura };
        this.vestir();
      };
      alca.addEventListener("pointermove", andar);
      alca.addEventListener("lostpointercapture", () => alca.removeEventListener("pointermove", andar), { once: true });
    });
  }

  get editando(): boolean {
    return this.edicao !== null;
  }

  /** `t` novo ainda não está no documento. */
  abrir(t: Texto, novo: boolean): void {
    this.fechar();
    this.edicao = { antes: novo ? null : t, t };
    this.campo.value = t.texto;
    this.caixa.hidden = false;
    this.itens.get(t.id)?.el.remove();
    this.itens.delete(t.id);
    this.vestir();
    this.focar();
    this.campo.setSelectionRange(t.texto.length, t.texto.length);
  }

  focar(): void {
    if (this.edicao) this.campo.focus({ preventScroll: true });
  }

  /** Cor, tamanho e negrito do texto que está sendo digitado. */
  estilizar(e: EstiloTexto): void {
    if (!this.edicao) return;
    this.edicao.t = { ...this.edicao.t, ...e };
    this.vestir();
  }

  fechar(): void {
    const e = this.edicao;
    if (!e) return;
    // antes de tudo: tirar o campo da tela dispara `blur`, que volta aqui
    this.edicao = null;
    clearTimeout(this.relogio);
    this.caixa.hidden = true;
    this.avisos.pronto(e.antes, e.t.texto.trim() ? { ...e.t, texto: e.t.texto.trimEnd() } : null);
  }

  private medir(): void {
    if (!this.edicao) return;
    const { t } = this.edicao;
    this.campo.style.height = "0";
    const altura = Math.max(this.campo.scrollHeight, t.tamanho * ENTRELINHA);
    this.campo.style.height = `${altura}px`;
    this.edicao.t = { ...t, texto: this.campo.value, altura };
  }

  private vestir(): void {
    if (!this.edicao) return;
    this.pintarEm(this.campo, this.edicao.t);
    this.medir();
    this.posicionar(this.caixa, this.edicao.t, this.camera, 0, 0);
  }

  private pintarEm(el: HTMLElement, t: Texto): void {
    el.style.width = `${t.largura}px`;
    el.style.fontSize = `${t.tamanho}px`;
    el.style.fontWeight = t.negrito ? "700" : "400";
    el.style.color = hex(corNaTela(t.cor, this.escuro));
  }

  private posicionar(el: HTMLElement, t: Texto, c: Camera, dx: number, dy: number): void {
    // a conta em 64 bits: longe do centro, `left` e `top` perderiam precisão
    const [x, y] = [(t.x + dx - c.x) * c.escala, (t.y + dy - c.y) * c.escala];
    el.style.transform = `translate(${x}px, ${y}px) scale(${c.escala})`;
  }

  /** `camaraDe`: por onde se vê cada texto; `null`, se ele não está à vista. */
  mostrar(
    textos: ReadonlyMap<number, Texto>,
    camaraDe: (t: Texto) => Camera | null,
    escuro: boolean,
    movendo: { ids: ReadonlySet<number>; dx: number; dy: number } | null,
  ): void {
    const mudouPapel = this.escuro !== escuro;
    this.escuro = escuro;
    for (const [id, { el }] of this.itens)
      if (!textos.has(id)) {
        el.remove();
        this.itens.delete(id);
      }
    for (const t of textos.values()) {
      if (this.edicao?.t.id === t.id) continue;
      let i = this.itens.get(t.id);
      if (!i) {
        const el = document.createElement("div");
        el.className = "texto";
        this.el.insertBefore(el, this.caixa);
        i = { t, escuro: !escuro, el };
        this.itens.set(t.id, i);
      }
      const c = camaraDe(t);
      if (i.el.hidden !== (c === null)) i.el.hidden = c === null;
      if (!c) continue;
      if (i.t !== t || i.escuro !== escuro) {
        i.el.textContent = t.texto;
        this.pintarEm(i.el, t);
        i.t = t;
        i.escuro = escuro;
      }
      const m = movendo?.ids.has(t.id) ? movendo : null;
      this.posicionar(i.el, t, c, m?.dx ?? 0, m?.dy ?? 0);
    }
    if (!this.edicao) return;
    const c = camaraDe(this.edicao.t);
    if (c) this.camera = c;
    if (mudouPapel) this.vestir();
    else this.posicionar(this.caixa, this.edicao.t, this.camera, 0, 0);
  }

  limpar(): void {
    for (const { el } of this.itens.values()) el.remove();
    this.itens.clear();
  }

  /** Os mesmos textos numa imagem (a miniatura). `dpr`: pixels da imagem por pixel da câmera. */
  desenharEm(g: OffscreenCanvasRenderingContext2D, textos: Iterable<Texto>, c: Camera, dpr: number): void {
    const fonte = getComputedStyle(this.el).fontFamily;
    g.textBaseline = "alphabetic";
    for (const t of textos) {
      g.setTransform(c.escala * dpr, 0, 0, c.escala * dpr, (t.x - c.x) * c.escala * dpr, (t.y - c.y) * c.escala * dpr);
      g.font = `${t.negrito ? 700 : 400} ${t.tamanho}px ${fonte}`;
      g.fillStyle = hex(corNaTela(t.cor, this.escuro));
      quebrar(t.texto, t.largura, (s) => g.measureText(s).width).forEach((linha, i) => {
        g.fillText(linha, 0, (i + 1) * t.tamanho * ENTRELINHA - t.tamanho * 0.35);
      });
    }
    g.resetTransform();
  }
}
