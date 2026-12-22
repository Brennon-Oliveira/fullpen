import type { Caderno } from "../api";
import { isDark, onThemeChange } from "../theme";
import { CamadaPdf } from "./camada-pdf";
import { aproximar, arrastar, type Camera, enquadrar } from "./camera";
import { apagarTrecho, numerar } from "./corte";
import { cursorDaPonta } from "./cursor";
import type { Documento, Mudanca } from "./documento";
import { ligarEntrada } from "./entrada";
import {
  ajeitaFormas,
  aoMudarFerramenta,
  apagaInteiro,
  corNaTela,
  dedoEscreve,
  estilo,
  ferramenta,
  RAIO_BORRACHA,
} from "./ferramentas";
import { ajustar, type Forma, type P, pontosDe, reconhecer, retaSolta, tracoDaForma } from "./formas";
import { type Bloco, dispor, type Folha } from "./paginas";
import { type Amostra, Pena } from "./pena";
import { type Cor, type Fundo, Pintor } from "./pintor";
import { apagadosPor } from "./rabisco";
import { dentroDoLaco, deslocar, type Traco, toca, unirCaixas } from "./traco";

/**
 * A tela infinita. Duas camadas:
 *
 * - a seca tem papel, PDF e tinta pronta, e só é redesenhada quando algo muda;
 * - a molhada tem só o traço em andamento, num canvas de baixa latência. Escrever custa o desenho de
 *   um traço, não importa o tamanho do caderno.
 */

/** Um caderno aberto numa aba: sobrevive à troca de abas, com o desfazer e o lugar na tela. */
export interface Sessao {
  caderno: Caderno;
  doc: Documento;
  camera: Camera | null;
  buscarBloco(b: Bloco): Promise<ArrayBuffer>;
}

export interface AvisosEditor {
  /** Escala, seleção ou histórico mudou: atualize botões e textos. */
  mudou(): void;
  falhou(err: unknown): void;
}

interface RastroDoSistema {
  updateInkTrailStartPoint(e: PointerEvent, estilo: { color: string; diameter: number }): void;
}

/** Caneta parada por este tempo, sem sair do lugar, pede a forma. */
const SEGURAR_MS = 450;
/** Px na tela. A mão nunca fica imóvel: menos que `TREMOR` é parada. */
const TREMOR = 5;
const FORMA_MIN = 24;
const RETA_SOLTA_MIN = 120;
const RABISCO_MIN = 14;

/** A forma que tomou o lugar do traço, enquanto a caneta não sobe. */
interface FormaViva {
  /** Como foi reconhecida, com a caneta em `de` (relativo à origem do traço). */
  base: Forma;
  de: P;
  original: Traco;
  traco: Traco;
  /** A caneta já saiu do lugar: a forma a acompanha. */
  solta: boolean;
}

const MINIATURA = { largura: 480, altura: 320 };
const deCor = (c: Cor) => hex(c.reduce((s, v) => (s << 8) | Math.round(v * 255), 0));
const hex = (cor: number) => `#${cor.toString(16).padStart(6, "0")}`;

/** Lê uma cor do tema (em qualquer notação CSS) como RGB de 0 a 1. */
function corDoTema(nome: string): Cor {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return [1, 1, 1];
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || "#fff";
  g.fillRect(0, 0, 1, 1);
  const [r, v, b] = g.getImageData(0, 0, 1, 1).data;
  return [r / 255, v / 255, b / 255];
}

export class Editor {
  readonly el: HTMLElement;
  private readonly seca: Pintor;
  private readonly molhada: Pintor;
  private readonly moldura: SVGSVGElement;
  private readonly borracha: HTMLElement;
  private sessao: Sessao | null = null;
  private pararDeOuvir: (() => void) | null = null;
  private pdf: CamadaPdf | null = null;
  private folhas: Folha[] = [];
  private camera: Camera = { x: 0, y: 0, escala: 1 };
  private dpr = 1;
  private w = 1;
  private h = 1;
  private fundo: Fundo = { papel: "liso", fundo: [1, 1, 1], linha: [0, 0, 0], escuro: false };

  private quadro = 0;
  private secaSuja = false;
  private molhadaSuja = false;
  /** Quadros em que a camada molhada ainda mostra o traço que acabou de secar. */
  private segurar = 0;

  private pena: Pena | null = null;
  private previstas: readonly Amostra[] = [];
  private rastro: RastroDoSistema | null = null;
  private forma: FormaViva | null = null;
  private parada: { x: number; y: number; relogio: number } | null = null;
  private cursor = "";
  /** `restos`: o que sobra de cada traço em que a borracha já encostou, pela id dele. */
  private apagando: { x: number; y: number; restos: Map<number, readonly Traco[]> } | null = null;
  private laco: number[] | null = null;
  private movendo: { x: number; y: number; dx: number; dy: number } | null = null;
  private selecao: Traco[] = [];
  private inercia: { vx: number; vy: number; t: number } | null = null;
  private zoomPendente: { log: number; x: number; y: number } | null = null;
  private readonly desligar: (() => void)[] = [];

  constructor(private readonly avisos: AvisosEditor) {
    this.el = document.createElement("div");
    this.el.className = "folha";
    const canvas = (classe: string) => {
      const c = document.createElement("canvas");
      c.className = classe;
      this.el.append(c);
      return c;
    };
    this.seca = new Pintor(canvas("seca"), { alpha: false, powerPreference: "high-performance" });
    this.molhada = new Pintor(canvas("molhada"), {
      alpha: true,
      premultipliedAlpha: true,
      desynchronized: true,
      powerPreference: "high-performance",
    });
    this.moldura = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.moldura.classList.add("moldura");
    this.borracha = document.createElement("div");
    this.borracha.className = "borracha";
    this.borracha.hidden = true;
    this.el.append(this.moldura, this.borracha);

    for (const p of [this.seca, this.molhada]) {
      p.canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
      p.canvas.addEventListener("webglcontextrestored", () => this.recriar(p));
    }
    const medidor = new ResizeObserver((es) => this.medir(es[0]));
    try {
      medidor.observe(this.el, { box: "device-pixel-content-box" });
    } catch {
      medidor.observe(this.el);
    }
    this.desligar.push(
      () => medidor.disconnect(),
      onThemeChange(() => this.lerTema()),
      aoMudarFerramenta(() => {
        this.el.dataset.ferramenta = ferramenta();
        this.atualizarCursor();
        if (ferramenta() !== "laco") this.selecionar([]);
      }),
      ligarEntrada(this.el, {
        paraMundo: (x, y) => ({ x: this.camera.x + x / this.camera.escala, y: this.camera.y + y / this.camera.escala }),
        comecar: (a, apagar) => this.comecar(a, apagar),
        continuar: (as) => this.continuar(as),
        prever: (as, e) => this.prever(as, e),
        terminar: () => this.terminar(),
        cancelar: () => this.cancelar(),
        arrastar: (dx, dy) => this.irPara(arrastar(this.camera, dx, dy)),
        aproximar: (f, x, y, suave) => this.aproximar(f, x, y, suave),
        soltar: (vx, vy) => {
          if (Math.hypot(vx, vy) < 0.15) return;
          this.inercia = { vx, vy, t: performance.now() };
          this.pedir();
        },
        parar: () => {
          this.inercia = null;
        },
        dedoEscreve,
      }),
    );
    this.el.dataset.ferramenta = ferramenta();
    void this.pedirRastro();
  }

  /** No Windows o próprio compositor pode desenhar a ponta do traço à frente do nosso quadro. */
  private async pedirRastro(): Promise<void> {
    const ink = (navigator as { ink?: { requestPresenter(o: object): Promise<RastroDoSistema> } }).ink;
    try {
      this.rastro = (await ink?.requestPresenter({ presentationArea: this.molhada.canvas })) ?? null;
    } catch {
      this.rastro = null; // sem ele valem as amostras previstas
    }
  }

  // ---- caderno ----

  abrir(s: Sessao): void {
    this.guardar();
    this.sessao = s;
    this.selecao = [];
    this.folhas = dispor(s.caderno.paginas ?? []);
    this.montarPdf();
    this.lerTema();
    this.carregarTracos();
    this.pararDeOuvir = s.doc.aoMudar((m) => this.aplicar(m));
    this.camera = s.camera ?? s.caderno.vista ?? this.vistaInicial();
    this.atualizarCursor();
    this.desenharMoldura();
    this.sujar();
    this.avisos.mudou();
  }

  /** Solta o caderno atual, lembrando a câmera na sessão. */
  guardar(): void {
    if (this.pena || this.apagando || this.laco || this.movendo) this.terminar();
    if (this.sessao) this.sessao.camera = this.camera;
    this.pararDeOuvir?.();
    this.pararDeOuvir = null;
    this.pdf?.destruir();
    this.pdf = null;
    this.inercia = null;
    this.zoomPendente = null;
    this.sessao = null;
    this.selecao = [];
  }

  private montarPdf(): void {
    const s = this.sessao;
    this.pdf = null;
    if (!s || this.folhas.length === 0) return;
    this.pdf = new CamadaPdf(
      this.seca,
      this.folhas,
      (b) => s.buscarBloco(b),
      () => this.sujar(),
      (err) => this.avisos.falhou(err),
    );
  }

  private carregarTracos(): void {
    this.seca.limparTracos();
    const tracos = [...(this.sessao?.doc.tracos.values() ?? [])].sort((a, b) => a.id - b.id);
    for (const t of tracos) this.seca.por(t);
  }

  private recriar(p: Pintor): void {
    p.iniciar();
    if (p === this.seca) {
      this.montarPdf(); // as texturas antigas morreram com o contexto
      this.carregarTracos();
    }
    this.sujar();
  }

  private aplicar(m: Mudanca): void {
    for (const id of m.removidos) this.seca.esconder(id);
    for (const t of m.gravados) this.seca.por(t);
    if (this.selecao.length) {
      const doc = this.sessao?.doc;
      this.selecionar(this.selecao.flatMap((t) => doc?.tracos.get(t.id) ?? []));
    }
    this.sujar();
    this.avisos.mudou();
  }

  private vistaInicial(): Camera {
    const f = this.folhas[0];
    if (!f) return { x: -this.w / 2, y: -this.h / 3, escala: 1 };
    const largura = Math.min(1.5, Math.max(0.2, (this.w - 48) / f.largura));
    return { x: -this.w / 2 / largura, y: -24 / largura, escala: largura };
  }

  /** Enquadra tudo o que há no caderno (a página da vez, num PDF). */
  verTudo(): void {
    const doc = this.sessao?.doc;
    if (!doc) return;
    const caixa =
      unirCaixas([
        ...[...doc.tracos.values()].map((t) => t.caixa),
        ...this.folhas.slice(0, 1).map((f) => [f.x, f.y, f.x + f.largura, f.y + f.altura] as const),
      ]) ?? null;
    this.irPara(caixa ? enquadrar(caixa, this.w, this.h) : this.vistaInicial());
  }

  definirPapel(papel: Fundo["papel"]): void {
    if (!this.sessao) return;
    this.sessao.caderno = { ...this.sessao.caderno, papel };
    this.lerTema();
  }

  // ---- medidas e tema ----

  private medir(e: ResizeObserverEntry): void {
    const px = e.devicePixelContentBoxSize?.[0];
    this.w = Math.max(1, e.contentRect.width);
    this.h = Math.max(1, e.contentRect.height);
    const antes = this.sessao && !this.sessao.camera && !this.sessao.caderno.vista && this.seca.largura <= 1;
    this.dpr = px ? px.inlineSize / this.w : devicePixelRatio;
    const [lw, lh] = px
      ? [px.inlineSize, px.blockSize]
      : [Math.round(this.w * this.dpr), Math.round(this.h * this.dpr)];
    if (lw !== this.seca.largura || lh !== this.seca.altura) {
      this.seca.medir(lw, lh);
      this.molhada.medir(lw, lh);
    }
    if (antes) this.camera = this.vistaInicial();
    this.desenharMoldura();
    // mudar o tamanho apaga o canvas: desenha já, sem um quadro em branco
    this.pintarSeca();
    this.molhadaSuja = true;
    this.pedir();
  }

  private lerTema(): void {
    const pdf = this.folhas.length > 0;
    // página de PDF é papel branco: a tinta sobre ela não pode ser clareada
    const escuro = isDark() && !pdf;
    this.fundo = {
      papel: pdf ? "liso" : (this.sessao?.caderno.papel ?? "liso"),
      fundo: corDoTema(pdf ? "--mesa" : "--papel"),
      linha: corDoTema("--papel-linha"),
      escuro,
    };
    this.atualizarCursor();
    this.sujar();
  }

  private atualizarCursor(): void {
    const anel = deCor(this.fundo.fundo);
    const { caneta, cor, largura } = estilo();
    const css =
      ferramenta() === "borracha"
        ? cursorDaPonta({ diametro: RAIO_BORRACHA * 2, cor: deCor(corDoTema("--accent")), anel, vazada: true })
        : cursorDaPonta({
            diametro: largura * this.camera.escala,
            cor: hex(caneta === "marca" ? cor : corNaTela(cor, this.fundo.escuro)),
            anel,
            opacidade: caneta === "marca" ? 0.6 : 1,
          });
    if (css === this.cursor) return;
    this.cursor = css;
    this.el.style.setProperty("--ponta", css);
  }

  // ---- quadro ----

  private sujar(): void {
    this.secaSuja = true;
    this.pedir();
  }

  private pedir(): void {
    if (!this.quadro) this.quadro = requestAnimationFrame((t) => this.pintar(t));
  }

  private pintar(t: number): void {
    this.quadro = 0;
    this.andarSozinha(t);
    if (this.secaSuja) this.pintarSeca();
    if (this.segurar > 0) {
      this.segurar--;
      this.pedir();
    } else if (this.molhadaSuja || this.pena) this.pintarMolhada();
  }

  /** Inércia e zoom suave, no relógio do quadro. */
  private andarSozinha(t: number): void {
    const i = this.inercia;
    if (i) {
      const dt = Math.min(50, Math.max(0, t - i.t));
      const freio = Math.exp(-dt / 325);
      const andado = 325 * (1 - freio);
      this.irPara(arrastar(this.camera, i.vx * andado, i.vy * andado));
      const seguinte = { vx: i.vx * freio, vy: i.vy * freio, t };
      this.inercia = Math.hypot(seguinte.vx, seguinte.vy) > 0.02 ? seguinte : null;
      if (this.inercia) this.pedir();
    }
    const z = this.zoomPendente;
    if (z) {
      const parte = Math.abs(z.log) < 0.004 ? z.log : z.log * 0.32;
      this.zoomPendente = parte === z.log ? null : { ...z, log: z.log - parte };
      this.irPara(aproximar(this.camera, Math.exp(parte), z.x, z.y));
      if (this.zoomPendente) this.pedir();
    }
  }

  private cena(p: Pintor, c: Camera, dpr: number, w: number, h: number): void {
    p.pintarPapel(c, dpr, this.fundo);
    this.pdf?.pintar(c, dpr, w, h);
    p.pintarTracos(c, dpr, this.fundo.escuro);
  }

  private pintarSeca(): void {
    this.secaSuja = false;
    this.cena(this.seca, this.camera, this.dpr, this.w, this.h);
    const { apagando, movendo, pena } = this;
    for (const t of apagando ? [...apagando.restos.values()].flat() : [])
      this.seca.pintarSolto(t, [t.pts], this.camera, this.dpr, this.fundo.escuro, false);
    if (movendo) {
      const c = { ...this.camera, x: this.camera.x - movendo.dx, y: this.camera.y - movendo.dy };
      for (const t of this.selecao) this.seca.pintarSolto(t, [t.pts], c, this.dpr, this.fundo.escuro, false);
    }
    // o marca-texto fica por baixo da tinta já no primeiro instante: ele é desenhado na camada seca
    if (pena?.estilo.caneta === "marca")
      this.seca.pintarSolto(this.soltoDaPena(pena), this.partes(pena), this.camera, this.dpr, this.fundo.escuro, false);
  }

  private soltoDaPena(p: Pena) {
    return { caneta: p.estilo.caneta, cor: p.estilo.cor, ox: p.ox, oy: p.oy };
  }

  private partes(p: Pena): Float32Array[] {
    if (this.forma) return [this.forma.traco.pts];
    return [p.prontos(), p.cauda(this.rastro ? [] : this.previstas)];
  }

  private pintarMolhada(): void {
    this.molhadaSuja = false;
    this.molhada.limpar();
    const p = this.pena;
    if (p && p.estilo.caneta !== "marca")
      this.molhada.pintarSolto(this.soltoDaPena(p), this.partes(p), this.camera, this.dpr, this.fundo.escuro, true);
  }

  // ---- câmera ----

  /** O papel é escuro (tema escuro, fora de um PDF). */
  get escuro(): boolean {
    return this.fundo.escuro;
  }

  get escala(): number {
    return this.camera.escala;
  }

  get vista(): Camera {
    return this.camera;
  }

  private irPara(c: Camera): void {
    if (this.pena) return; // a tela não anda debaixo da caneta
    if (c.escala !== this.camera.escala) {
      this.camera = c;
      this.atualizarCursor();
    }
    this.camera = c;
    this.desenharMoldura();
    this.sujar();
    this.avisos.mudou();
  }

  private aproximar(fator: number, x: number, y: number, suave: boolean): void {
    if (suave) {
      this.zoomPendente = { log: (this.zoomPendente?.log ?? 0) + Math.log(fator), x, y };
      this.pedir();
    } else {
      this.zoomPendente = null;
      this.irPara(aproximar(this.camera, fator, x, y));
    }
  }

  /** Zoom pelos botões, no centro da tela. */
  zoomNoCentro(fator: number): void {
    this.aproximar(fator, this.w / 2, this.h / 2, true);
  }

  zoomEm(escala: number): void {
    this.zoomNoCentro(escala / this.camera.escala);
  }

  // ---- escrita, borracha e laço ----

  private comecar(a: Amostra, apagar: boolean): void {
    if (!this.sessao) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const f = ferramenta();
    if (apagar || f === "borracha") {
      this.selecionar([]);
      this.apagando = { x: a.x, y: a.y, restos: new Map() };
      this.el.classList.add("apagando");
      this.apagarAte(a);
      return;
    }
    if (f === "laco") {
      const c = unirCaixas(this.selecao.map((t) => t.caixa));
      const m = 10 / this.camera.escala;
      if (c && a.x > c[0] - m && a.x < c[2] + m && a.y > c[1] - m && a.y < c[3] + m) {
        this.movendo = { x: a.x, y: a.y, dx: 0, dy: 0 };
        for (const t of this.selecao) this.seca.esconder(t.id);
        this.sujar();
      } else {
        this.selecionar([]);
        this.laco = [a.x, a.y];
      }
      return;
    }
    this.previstas = [];
    this.segurar = 0;
    this.pena = new Pena(estilo(), this.camera.escala, a);
    this.vigiarParada(a);
    this.sujarPena();
  }

  private sujarPena(): void {
    if (this.pena?.estilo.caneta === "marca") this.secaSuja = true;
    else this.molhadaSuja = true;
    this.pedir();
  }

  private continuar(as: readonly Amostra[]): void {
    if (this.pena) {
      const ultima = as[as.length - 1];
      if (this.forma) {
        if (ultima) this.levarForma(ultima);
        return;
      }
      for (const a of as) {
        this.pena.adicionar(a);
        this.vigiarParada(a);
      }
      this.previstas = [];
      this.sujarPena();
    } else if (this.apagando) for (const a of as) this.apagarAte(a);
    else if (this.laco) {
      for (const a of as) this.laco.push(a.x, a.y);
      this.desenharMoldura();
    } else if (this.movendo) {
      const a = as[as.length - 1];
      if (!a) return;
      this.movendo.dx = a.x - this.movendo.x;
      this.movendo.dy = a.y - this.movendo.y;
      this.desenharMoldura();
      this.sujar();
    }
  }

  // ---- formas ----

  /** Rearma o relógio sempre que a caneta sai do lugar: parada, ela pode nem mandar eventos. */
  private vigiarParada(a: Amostra): void {
    const p = this.parada;
    if (p && Math.hypot(a.x - p.x, a.y - p.y) * this.camera.escala < TREMOR) return;
    clearTimeout(p?.relogio);
    this.parada = { x: a.x, y: a.y, relogio: window.setTimeout(() => this.ajeitar(), SEGURAR_MS) };
  }

  /** A caneta parou: se o desenho parece uma forma, ela aparece já, sem esperar a caneta subir. */
  private ajeitar(): void {
    const { pena, parada } = this;
    if (!pena || !parada || this.forma || !ajeitaFormas()) return;
    const original = pena.terminar(0);
    const base = reconhecer(pontosDe(original), FORMA_MIN / this.camera.escala);
    if (!base) return;
    const de: P = [parada.x - pena.ox, parada.y - pena.oy];
    this.forma = { base, de, original, traco: this.tracar(base, original), solta: false };
    this.previstas = [];
    this.sujarPena();
  }

  private tracar(f: Forma, original: Traco): Traco {
    return tracoDaForma(f, original, 0.05 / this.camera.escala);
  }

  private levarForma(a: Amostra): void {
    const f = this.forma;
    if (!f) return;
    const para: P = [a.x - f.original.ox, a.y - f.original.oy];
    // o tremor de quem só está segurando não mexe na forma recém-ajeitada
    if (!f.solta && Math.hypot(para[0] - f.de[0], para[1] - f.de[1]) * this.camera.escala < TREMOR * 1.6) return;
    f.solta = true;
    f.traco = this.tracar(ajustar(f.base, f.de, para), f.original);
    this.sujarPena();
  }

  private prever(as: readonly Amostra[], e: PointerEvent): void {
    const p = this.pena;
    if (!p || this.forma) return;
    // muito à frente a previsão erra na curva e o traço "chicoteia": duas amostras bastam
    this.previstas = as.slice(0, 2);
    if (!this.rastro || p.estilo.caneta === "marca" || p.estilo.caneta === "lapis") return;
    const fim = p.cauda();
    const raio = fim[fim.length - 3] ?? 1;
    try {
      this.rastro.updateInkTrailStartPoint(e, {
        color: hex(corNaTela(p.estilo.cor, this.fundo.escuro)),
        diameter: Math.max(1, raio * 2 * this.camera.escala),
      });
    } catch {
      this.rastro = null; // evento sintético ou recurso desligado: volta às previstas
    }
  }

  private apagarAte(a: Amostra): void {
    const g = this.apagando;
    const doc = this.sessao?.doc;
    if (!g || !doc) return;
    const r = RAIO_BORRACHA / this.camera.escala;
    let mudou = false;
    for (const t of doc.tracos.values()) {
      const restos = g.restos.get(t.id);
      let novos: readonly Traco[] | null = null;
      if (apagaInteiro()) {
        if (!restos && toca(t, g.x, g.y, a.x, a.y, r)) novos = [];
      } else {
        const cortes = (restos ?? [t]).map((p) => ({ p, sobra: apagarTrecho(p, g.x, g.y, a.x, a.y, r) }));
        if (cortes.some((c) => c.sobra)) novos = cortes.flatMap((c) => c.sobra ?? [c.p]);
      }
      if (!novos) continue;
      if (!restos) this.seca.esconder(t.id);
      g.restos.set(t.id, novos);
      mudou = true;
    }
    g.x = a.x;
    g.y = a.y;
    this.borracha.hidden = false;
    this.borracha.style.transform = `translate(${(a.x - this.camera.x) * this.camera.escala}px, ${(a.y - this.camera.y) * this.camera.escala}px)`;
    if (mudou) this.sujar();
  }

  private terminar(): void {
    const doc = this.sessao?.doc;
    const { pena, forma, apagando, laco, movendo } = this;
    this.limparGesto();
    if (!doc) return;
    if (pena) {
      this.guardarTraco(doc, pena, forma);
      // a camada seca já desenha o traço no próximo quadro; a molhada o segura até lá, para não piscar
      this.segurar = 2;
      this.molhadaSuja = true;
    } else if (apagando)
      doc.editar(
        [...apagando.restos.keys()].flatMap((id) => doc.tracos.get(id) ?? []),
        [...apagando.restos.values()].flatMap((ps) => numerar(ps, () => doc.novaId())),
      );
    else if (laco) this.selecionar([...doc.tracos.values()].filter((t) => dentroDoLaco(t, laco)));
    else if (movendo) {
      const { dx, dy } = movendo;
      if (dx || dy) {
        const antes = this.selecao;
        const depois = antes.map((t) => deslocar(t, dx, dy));
        this.selecao = depois;
        doc.editar(antes, depois);
      } else for (const t of this.selecao) this.seca.por(t);
      this.sujar();
    }
  }

  /**
   * O traço que terminou vira forma, reta, rabisco que apaga ou só tinta. O que o app decidiu sem a
   * pessoa ver antes (reta solta e rabisco) é uma segunda edição: desfazer devolve o que a mão fez.
   */
  private guardarTraco(doc: Documento, pena: Pena, forma: FormaViva | null): void {
    const id = doc.novaId();
    if (forma) {
      doc.editar([], [{ ...forma.traco, id }]);
      return;
    }
    const traco = pena.terminar(id);
    const { escala } = this.camera;
    const apagados = apagadosPor(traco, doc.tracos.values(), RABISCO_MIN / escala);
    const reta = apagados.length || !ajeitaFormas() ? null : retaSolta(pontosDe(traco), RETA_SOLTA_MIN / escala);
    doc.editar([], [traco]);
    if (apagados.length) doc.editar([...apagados, traco], []);
    else if (reta) doc.editar([traco], [this.tracar(reta, traco)]);
  }

  private cancelar(): void {
    const { apagando, movendo } = this;
    this.limparGesto();
    const doc = this.sessao?.doc;
    for (const id of apagando?.restos.keys() ?? []) {
      const t = doc?.tracos.get(id);
      if (t) this.seca.por(t);
    }
    if (movendo) for (const t of this.selecao) this.seca.por(t);
    this.molhadaSuja = true;
    this.sujar();
  }

  private limparGesto(): void {
    this.pena = null;
    this.forma = null;
    clearTimeout(this.parada?.relogio);
    this.parada = null;
    this.apagando = null;
    this.el.classList.remove("apagando");
    this.laco = null;
    this.movendo = null;
    this.previstas = [];
    this.borracha.hidden = true;
    this.desenharMoldura();
  }

  // ---- seleção ----

  get temSelecao(): boolean {
    return this.selecao.length > 0;
  }

  selecionar(ts: Traco[]): void {
    if (ts.length === 0 && this.selecao.length === 0) return;
    this.selecao = ts;
    this.desenharMoldura();
    this.avisos.mudou();
  }

  selecionarTudo(): void {
    this.selecionar([...(this.sessao?.doc.tracos.values() ?? [])]);
  }

  apagarSelecao(): void {
    const s = this.selecao;
    this.selecionar([]);
    this.sessao?.doc.editar(s, []);
  }

  duplicarSelecao(): void {
    const doc = this.sessao?.doc;
    if (!doc || !this.temSelecao) return;
    const d = 24 / this.camera.escala;
    const copias = [...this.selecao].sort((a, b) => a.id - b.id).map((t) => deslocar(t, d, d, doc.novaId()));
    doc.editar([], copias);
    this.selecionar(copias);
  }

  pintarSelecao(cor: number): void {
    const novos = this.selecao.map((t) => ({ ...t, cor }));
    this.sessao?.doc.editar(this.selecao, novos);
  }

  private desenharMoldura(): void {
    const { camera: c, laco, movendo } = this;
    const forma = (nome: string, attrs: Record<string, string | number>) => {
      const e = document.createElementNS("http://www.w3.org/2000/svg", nome);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      return e;
    };
    const itens: SVGElement[] = [];
    if (laco) {
      let pts = "";
      for (let i = 0; i < laco.length; i += 2)
        pts += `${((laco[i] - c.x) * c.escala).toFixed(1)},${((laco[i + 1] - c.y) * c.escala).toFixed(1)} `;
      itens.push(forma("polygon", { points: pts, class: "laco" }));
    }
    const s = unirCaixas(this.selecao.map((t) => t.caixa));
    if (s) {
      const [dx, dy] = movendo ? [movendo.dx, movendo.dy] : [0, 0];
      itens.push(
        forma("rect", {
          x: (s[0] + dx - c.x) * c.escala - 6,
          y: (s[1] + dy - c.y) * c.escala - 6,
          width: (s[2] - s[0]) * c.escala + 12,
          height: (s[3] - s[1]) * c.escala + 12,
          rx: 6,
          class: "selecao",
        }),
      );
    }
    if (itens.length || this.moldura.childElementCount) this.moldura.replaceChildren(...itens);
  }

  // ---- miniatura ----

  /** Imagem para a biblioteca: a primeira página, ou o enquadramento do que foi escrito. */
  async miniatura(): Promise<Uint8Array | null> {
    const doc = this.sessao?.doc;
    if (!doc) return null;
    if (this.pdf && !this.pdf.temBase(0)) return null; // sairia uma página em branco
    const { largura: w, altura: h } = MINIATURA;
    const f = this.folhas[0];
    const tinta = unirCaixas([...doc.tracos.values()].map((t) => t.caixa));
    const caixa = f ? ([f.x, f.y, f.x + f.largura, f.y + (f.largura * h) / w] as const) : tinta;
    if (!caixa) return null;
    const c = enquadrar(caixa, w / 2, h / 2, f ? 0 : 14, 2);
    const img = this.seca.fotografar(w, h, () => this.cena(this.seca, c, 2, w / 2, h / 2));
    this.sujar(); // a cena pediu blocos para a miniatura: refaz a lista para o que está na tela
    const tela = new OffscreenCanvas(w, h);
    tela.getContext("2d")?.putImageData(img, 0, 0);
    const blob = await tela.convertToBlob({ type: "image/webp", quality: 0.85 });
    return new Uint8Array(await blob.arrayBuffer());
  }
}
