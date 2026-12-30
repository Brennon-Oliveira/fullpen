import type { Caderno, CorPapel, PaginaDoCaderno, Texto } from "../api";
import { isDark, onThemeChange } from "../theme";
import { CamadaPdf } from "./camada-pdf";
import { CamadaTextos } from "./camada-textos";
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
  definirTexto,
  diametroDaBorracha,
  escolher,
  estilo,
  estiloTexto,
  ferramenta,
  firmeza,
  formaEscolhida,
  formaProporcional,
  seleciona,
  soCaneta,
} from "./ferramentas";
import {
  ajustar,
  type Forma,
  formaDoArrasto,
  moldeDaForma,
  type P,
  pontosDe,
  reconhecer,
  retaSolta,
  tracoDaForma,
} from "./formas";
import {
  caixaDe,
  chegarRolando,
  enquadrarFolha,
  folhaNoMeio,
  ladoAoSoltar,
  limitar,
  mostrarTrecho,
  PUXAR,
  prenderNaFolha,
  Roda,
  TOPO,
  vizinha,
} from "./navegacao";
import {
  type Bloco,
  comFolha,
  comFontes,
  dispor,
  FOLHA_SEM_FIM,
  type Folha,
  ladoDaFolha,
  semFolha,
  VAO_PAGINAS,
} from "./paginas";
import { type Amostra, comFirmeza, Pena, ponta } from "./pena";
import { type Cor, type Fundo, Pintor } from "./pintor";
import { apagadosPor } from "./rabisco";
import { caixaDe as caixaDaEscolha, linhaDe, NADA, naArea, noPonto, type Selecao, somar } from "./selecao";
import { caixaDoTexto, deslocarTexto, ENTRELINHA, larguraNova, textoEm } from "./textos";
import { type Caixa, cruzam, deslocar, type Traco, toca, unirCaixas } from "./traco";

/**
 * A folha em que se escreve: infinita, de rolagem ou em páginas (`navegacao.ts`). Duas camadas:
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
  /** O caderno passou a ter estas folhas: grave. */
  folhas(): void;
}

interface RastroDoSistema {
  updateInkTrailStartPoint(e: PointerEvent, estilo: { color: string; diameter: number }): void;
}

/** Caneta parada por este tempo, sem sair do lugar, pede a forma. */
const SEGURAR_MS = 450;
/** Px na tela. A mão nunca fica imóvel: menos que `TREMOR` é parada. */
const TREMOR = 5;
/** Na vista lateral, a faixa da borda da tela em que esperar, com a seleção na mão, leva à folha do lado. */
const BORDA_MOVER = 48;
const ESPERA_BORDA_MS = 600;
const FORMA_MIN = 24;
const RETA_SOLTA_MIN = 120;
const RABISCO_MIN = 14;
/** Um laço menor que isto é um toque. */
const TOQUE = 8;
/** Dois toques no mesmo lugar, neste tempo, são um toque duplo. */
const DUPLO_MS = 450;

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

/** Px na tela em volta da ponta em que o cursor ainda pega um traço. */
const ALCANCE = 5;
const cantos = ({ x, y, ax, ay }: { x: number; y: number; ax: number; ay: number }) => [x, y, ax, y, ax, ay, x, ay];

const VIRAR_MS = 240;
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
  private readonly textos: CamadaTextos;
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

  private mesa: Cor = [0, 0, 0];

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
  /** Com a ferramenta de formas: onde o arrasto começou (mundo) e o molde do traço. */
  private arrasto: { x: number; y: number; molde: Traco; saiu: boolean } | null = null;
  private shift = false;
  private cursor = "";
  /** `restos`: o que sobra de cada traço em que a borracha já encostou, pela id dele. */
  private apagando: { x: number; y: number; restos: Map<number, readonly Traco[]> } | null = null;
  private laco: number[] | null = null;
  /** Com o cursor: a área que se abre no vazio, somada ao que já estava selecionado. */
  private area: { x: number; y: number; ax: number; ay: number; base: Selecao } | null = null;
  /** `sob`: o que estava sob a ponta ao encostar. Sem sair do lugar, é um toque nele. */
  private movendo: { x: number; y: number; dx: number; dy: number; solta: boolean; sob: Selecao | null } | null = null;
  /** Movendo a seleção na vista lateral: onde a ponta está na tela e o relógio de quem espera na borda. */
  private ponta = { x: 0, y: 0, borda: 0 };
  private ultimoToque = { x: 0, y: 0, t: -Infinity };
  private pairando = 0;
  private escolha: Selecao = NADA;
  /** Com o texto na mão: onde a ponta encostou. */
  private tocando: { x: number; y: number } | null = null;
  /** Trechos achados pela procura, e qual é o da vez. */
  private achados: { caixas: readonly Caixa[]; atual: number } = { caixas: [], atual: -1 };
  private inercia: { vx: number; vy: number; t: number } | null = null;
  /** A folha da vez, na vista lateral. */
  private daVez = 0;
  private virando: { de: Camera; para: Camera; t0: number } | null = null;
  private readonly roda = new Roda();
  /** Px puxados além do fim do caderno. */
  private puxado = 0;
  /** Na vista lateral, a ponta encostou fora da folha: não há onde escrever. */
  private fora = false;
  /** Até onde vai a tinta (`null`: a recalcular). */
  private tinta: Caixa | null | undefined = null;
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
    this.textos = new CamadaTextos({
      rascunho: (t) => this.sessao?.doc.rascunhar(t),
      pronto: (antes, depois) => this.guardarTexto(antes, depois),
    });
    this.el.append(this.textos.el);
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
        if (!seleciona(ferramenta())) this.selecionar(NADA);
        if (ferramenta() === "texto") this.textos.estilizar(estiloTexto());
        else this.fecharTexto();
      }),
      ligarEntrada(this.el, {
        paraMundo: (x, y) => this.paraMundo(x, y),
        pousar: (x, y) => this.pousar(x, y),
        comecar: (a, apagar, somando) => this.comecar(a, apagar, somando),
        continuar: (as) => this.continuar(as),
        prever: (as, e) => this.prever(as, e),
        terminar: () => this.terminar(),
        cancelar: () => this.cancelar(),
        arrastar: (dx, dy) => this.arrastar(dx, dy),
        rolar: (dx, dy) => this.rolar(dx, dy),
        aproximar: (f, x, y, suave) => this.aproximar(f, x, y, suave),
        soltar: (vx, vy) => this.soltar(vx, vy),
        parar: () => this.parar(),
        dedoEscreve,
        soCaneta,
        pressao: (p) => comFirmeza(p, firmeza()),
      }),
    );
    this.el.dataset.ferramenta = ferramenta();
    this.el.addEventListener("pointermove", (e) => {
      this.shift = e.shiftKey;
      this.pairar(e);
    });
    this.el.addEventListener("pointerdown", (e) => {
      this.shift = e.shiftKey;
    });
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
    this.escolha = NADA;
    this.textos.limpar();
    this.achados = { caixas: [], atual: -1 };
    this.tinta = null;
    this.puxado = 0;
    this.montarFolhas();
    this.lerTema();
    this.carregarTracos();
    this.pararDeOuvir = s.doc.aoMudar((m) => this.aplicar(m));
    this.cobrirTinta();
    this.posicionar();
    this.atualizarCursor();
    this.desenharMoldura();
    this.sujar();
    this.avisos.mudou();
  }

  /** A câmera de um caderno que acabou de abrir. */
  private posicionar(): void {
    const s = this.sessao;
    if (!s) return;
    const vista = s.camera ?? s.caderno.vista;
    this.camera = vista ?? this.vistaInicial();
    this.daVez = folhaNoMeio(this.folhas, this.camera, this.h);
    // a vista guardada pode ser de outra janela, ou de folhas que já saíram
    if (vista) this.camera = this.lateral ? this.enquadrada() : this.nosLimites(vista);
  }

  /** Solta o caderno atual, lembrando a câmera na sessão. */
  guardar(): void {
    this.fecharTexto();
    if (this.emGesto) this.terminar();
    this.tocando = null;
    if (this.sessao) this.sessao.camera = this.camera;
    this.pararDeOuvir?.();
    this.pararDeOuvir = null;
    this.pdf?.destruir();
    this.pdf = null;
    this.parar();
    this.zoomPendente = null;
    this.sessao = null;
    this.escolha = NADA;
  }

  private montarFolhas(): void {
    const c = this.sessao?.caderno;
    this.folhas = c?.tipo === "rolagem" ? [FOLHA_SEM_FIM] : dispor(c?.paginas ?? []);
    this.montarPdf();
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
    if (m.folha) this.trocarFolha(m.folha, m.gravados.length + m.removidos.length > 0);
    for (const id of m.removidos) this.seca.esconder(id);
    for (const t of m.gravados) this.seca.por(t);
    this.tinta = null;
    this.cobrirTinta();
    if (this.temSelecao) {
      const doc = this.sessao?.doc;
      this.selecionar({
        tracos: this.escolha.tracos.flatMap((t) => doc?.tracos.get(t.id) ?? []),
        textos: this.escolha.textos.flatMap((t) => doc?.textos.get(t.id) ?? []),
      });
    }
    if (m.folha) this.olharTroca(m.folha);
    this.sujar();
    this.avisos.mudou();
  }

  private vistaInicial(): Camera {
    const f = this.folhas[0];
    if (!f) return { x: -this.w / 2, y: -this.h / 3, escala: 1 };
    if (this.lateral) return enquadrarFolha(f, this.w, this.h);
    return this.naLargura(f);
  }

  /** O começo da folha, com a largura dela na tela. */
  private naLargura(f: Folha): Camera {
    const escala = Math.min(1.5, Math.max(0.2, (this.w - 48) / f.largura));
    return { x: f.x + f.largura / 2 - this.w / 2 / escala, y: f.y - TOPO / escala, escala };
  }

  /** Enquadra tudo o que há na tela infinita; num caderno de folhas, a folha da vez. */
  verTudo(): void {
    if (!this.sessao) return;
    const f = this.folhas[this.indice];
    if (f && this.temFolhas) {
      this.irPara(enquadrarFolha(f, this.w, this.h));
      return;
    }
    const caixa = f ? null : this.caixaDaTinta();
    this.irPara(caixa ? enquadrar(caixa, this.w, this.h) : this.vistaInicial());
  }

  /** Conta também o texto digitado. */
  private caixaDaTinta(): Caixa | null {
    const doc = this.sessao?.doc;
    if (this.tinta === null && doc)
      this.tinta =
        unirCaixas([...[...doc.tracos.values()].map((t) => t.caixa), ...[...doc.textos.values()].map(caixaDoTexto)]) ??
        undefined;
    return this.tinta ?? null;
  }

  definirPapel(papel: Fundo["papel"]): void {
    if (!this.sessao) return;
    const { caderno } = this.sessao;
    // vale para todas as folhas, como em `definir_papel` no Rust
    const paginas = caderno.paginas?.map(({ papel: _, ...p }) => p);
    this.sessao.caderno = { ...caderno, papel, ...(paginas && { paginas }) };
    if (this.temFolhas) this.trocarFolhas(paginas ?? []);
    this.lerTema();
  }

  definirCorDoPapel(cor: CorPapel): void {
    if (!this.sessao) return;
    this.sessao.caderno = { ...this.sessao.caderno, cor };
    this.lerTema();
    this.avisos.mudou();
  }

  // ---- folhas ----

  /** Caderno de páginas (nem rolagem nem tela infinita). */
  get temFolhas(): boolean {
    return this.sessao?.caderno.tipo === "folhas" && this.folhas.length > 0;
  }

  get lateral(): boolean {
    return this.temFolhas && this.sessao?.caderno.lateral === true;
  }

  private get temPdf(): boolean {
    return this.temFolhas && this.folhas.some((f) => !f.branca);
  }

  private get indice(): number {
    return this.lateral ? this.daVez : folhaNoMeio(this.folhas, this.camera, this.h);
  }

  /** Folha da vez (a partir de 1) e quantas há, para a barra. */
  get posicao(): { folha: number; total: number } | null {
    return this.temFolhas ? { folha: this.indice + 1, total: this.folhas.length } : null;
  }

  definirLateral(lateral: boolean): void {
    if (!this.sessao || !this.temFolhas) return;
    this.fecharTexto();
    const i = this.indice;
    this.parar();
    this.selecionar(NADA);
    this.sessao.caderno = { ...this.sessao.caderno, lateral };
    this.daVez = i;
    this.irPara(lateral ? enquadrarFolha(this.folhas[i], this.w, this.h) : this.naLargura(this.folhas[i]));
  }

  private trocarFolhas(paginas: readonly PaginaDoCaderno[]): void {
    this.folhas = dispor(paginas);
    if (this.pdf) this.pdf.folhas = this.folhas;
  }

  private definirFolhas(quantas: number): void {
    const s = this.sessao;
    const paginas = s?.caderno.paginas;
    const ultima = paginas?.[paginas.length - 1];
    if (!s || !paginas || !ultima || quantas === paginas.length) return;
    const nova = { largura: ultima.largura, altura: ultima.altura, branca: true, papel: ultima.papel };
    const mais = Array.from({ length: Math.max(0, quantas - paginas.length) }, () => ({ ...nova }));
    s.caderno = { ...s.caderno, paginas: [...paginas.slice(0, quantas), ...mais] };
    // as texturas do PDF continuam valendo: só o fim mudou
    this.trocarFolhas(s.caderno.paginas ?? []);
    this.avisos.folhas();
    this.sujar();
    this.avisos.mudou();
  }

  /** Rolar além do fim cria folha, menos depois de uma página de PDF: aí, só pelo comando. */
  private get cresce(): boolean {
    return this.temFolhas && this.folhas[this.folhas.length - 1].branca === true;
  }

  acrescentarFolha(): void {
    if (!this.temFolhas) return;
    this.definirFolhas(this.folhas.length + 1);
    this.irParaFolha(this.folhas.length - 1);
  }

  private daFolha(lado: 0 | 1): Traco[] {
    const i = this.indice;
    const tracos = [...(this.sessao?.doc.tracos.values() ?? [])];
    return tracos.filter((t) => ladoDaFolha(this.folhas, i, t.caixa) === lado);
  }

  private textosDaFolha(lado: 0 | 1): Texto[] {
    const i = this.indice;
    const textos = [...(this.sessao?.doc.textos.values() ?? [])];
    return textos.filter((t) => ladoDaFolha(this.folhas, i, caixaDoTexto(t)) === lado);
  }

  /** A folha da vez não tem PDF, escrita nem texto. */
  get folhaVazia(): boolean {
    const vazia = this.daFolha(0).length + this.textosDaFolha(0).length === 0;
    return this.folhas[this.indice]?.branca === true && vazia;
  }

  /** Tira a folha da vez com o que há nela; as seguintes sobem, com a escrita. Dá para desfazer. */
  excluirFolha(): void {
    const s = this.sessao;
    if (!s?.caderno.paginas || !this.temFolhas || this.folhas.length < 2) return;
    if (this.emGesto) return;
    this.fecharTexto();
    this.parar();
    this.selecionar(NADA);
    const indice = this.indice;
    const sobe = this.folhas[indice].altura + VAO_PAGINAS;
    const depois = this.daFolha(1);
    const textos = this.textosDaFolha(1);
    s.doc.editar(
      [...this.daFolha(0), ...depois],
      depois.map((t) => deslocar(t, 0, -sobe)),
      { indice, antes: comFontes(s.caderno.paginas) },
      {
        antes: [...this.textosDaFolha(0), ...textos],
        depois: textos.map((t) => deslocarTexto(t, 0, -sobe)),
      },
    );
  }

  /** `mexeu`: há escrita que saiu do lugar. */
  private trocarFolha(folha: NonNullable<Mudanca["folha"]>, mexeu: boolean): void {
    const s = this.sessao;
    if (!s?.caderno.paginas) return;
    const { paginas } = s.caderno;
    s.caderno = { ...s.caderno, paginas: folha.volta ? comFolha(paginas, folha) : semFolha(paginas, folha.indice) };
    this.folhas = dispor(s.caderno.paginas ?? []);
    // as imagens das páginas são guardadas pelo número da folha, que mudou
    this.pdf?.destruir();
    this.montarPdf();
    // a procura traz os lugares novos quando a escrita for relida
    if (mexeu) this.achados = { caixas: [], atual: -1 };
    this.avisos.folhas();
  }

  /** Depois de excluir fica à vista a folha que tomou o lugar; ao desfazer, a que voltou. */
  private olharTroca({ indice, volta }: NonNullable<Mudanca["folha"]>): void {
    this.parar();
    this.zoomPendente = null;
    this.daVez = Math.min(indice, this.folhas.length - 1);
    if (this.lateral) this.camera = this.enquadrada();
    else if (volta) this.irParaFolha(indice);
    else this.camera = this.nosLimites(this.camera);
    this.desenharMoldura();
  }

  /** Tinta desfeita, refeita ou importada nunca fica além da última folha. */
  private cobrirTinta(): void {
    if (!this.cresce) return;
    const fim = this.caixaDaTinta()?.[3] ?? 0;
    const f = this.folhas[this.folhas.length - 1];
    const faltam = Math.ceil((fim - f.y - f.altura - VAO_PAGINAS) / (f.altura + VAO_PAGINAS));
    if (faltam > 0) this.definirFolhas(this.folhas.length + faltam);
  }

  /** Tira as folhas vazias do fim. Chame ao sair do caderno. */
  podarFolhas(): void {
    if (!this.cresce) return;
    const fim = this.caixaDaTinta()?.[3] ?? 0;
    let n = this.folhas.length;
    while (n > 1 && this.folhas[n - 1].branca && this.folhas[n - 1].y >= fim) n--;
    this.definirFolhas(n);
  }

  /** `folha` a partir de 0. Além do fim nasce uma, se o caderno cresce. */
  irParaFolha(folha: number): void {
    if (!this.temFolhas || this.pena) return;
    if (folha >= this.folhas.length && this.cresce) this.definirFolhas(this.folhas.length + 1);
    const j = Math.max(0, Math.min(this.folhas.length - 1, folha));
    this.parar();
    if (!this.lateral) {
      const { escala } = this.camera;
      this.virar(this.nosLimites({ ...this.camera, y: this.folhas[j].y - TOPO / escala }));
      return;
    }
    const i = this.daVez;
    if (Math.abs(i - j) === 1) this.trocarDaVez(j);
    else if (i !== j) {
      this.selecionar(NADA);
      this.daVez = j;
      this.camera = { ...this.camera, y: this.folhas[j].y };
    }
    const f = this.folhas[j];
    const topo = i === j ? this.camera.y : f.y - TOPO / this.camera.escala;
    const x = i === j ? this.camera.x : f.x + f.largura / 2 - this.w / 2 / this.camera.escala;
    this.virar(limitar({ x, y: topo, escala: this.camera.escala }, caixaDe(f), this.w, this.h));
  }

  /** Realça trechos escritos e mostra o da vez. `atual` fora da lista: só realça. */
  realcar(caixas: readonly Caixa[], atual: number, ir = true): void {
    this.achados = { caixas, atual };
    const alvo = caixas[atual];
    if (alvo && ir && !this.pena) this.mostrar(alvo);
    this.desenharMoldura();
  }

  private mostrar(caixa: Caixa): void {
    this.parar();
    this.zoomPendente = null;
    if (this.lateral) {
      const meio = { x: 0, y: (caixa[1] + caixa[3]) / 2, escala: 1 };
      const j = folhaNoMeio(this.folhas, meio, 0);
      if (Math.abs(j - this.daVez) === 1) this.trocarDaVez(j);
      else if (j !== this.daVez) {
        this.selecionar(NADA);
        this.daVez = j;
        this.camera = { ...this.camera, y: this.folhas[j].y };
      }
    }
    const para = this.nosLimites(mostrarTrecho(this.camera, caixa, this.w, this.h));
    if (para.escala === this.camera.escala) this.virar(para);
    else this.irPara(para);
  }

  passarFolha(lado: -1 | 1): void {
    this.irParaFolha(this.indice + lado);
  }

  /** A roda passou da borda da folha, na vista lateral. */
  private passarRolando(lado: -1 | 1): void {
    const [de, para] = [this.folhas[this.daVez], this.folhas[this.daVez + lado]];
    // na borda do caderno: nasce uma folha, ou nada muda
    if (!para) {
      this.passarFolha(lado);
      return;
    }
    const chegada = chegarRolando(de, para, this.camera, lado, this.w, this.h);
    this.trocarDaVez(this.daVez + lado);
    this.virar(chegada);
  }

  private virar(para: Camera): void {
    this.virando = { de: this.camera, para, t0: performance.now() };
    this.pedir();
  }

  /** A vizinha passa a ser a folha da vez. Nada se mexe na tela. */
  private trocarDaVez(j: number): void {
    const d = vizinha(this.folhas, this.daVez, j, this.w / this.camera.escala);
    this.selecionar(NADA);
    this.daVez = j;
    this.camera = { ...this.camera, x: this.camera.x + d.x, y: this.camera.y + d.y };
  }

  private enquadrada(): Camera {
    return enquadrarFolha(this.folhas[this.daVez], this.w, this.h);
  }

  /** O que a câmera pode mostrar. Na tela infinita, tudo. */
  private nosLimites(c: Camera): Camera {
    const f = this.folhas[0];
    if (!f) return c;
    if (this.lateral) return limitar(c, caixaDe(this.folhas[this.daVez]), this.w, this.h);
    const tinta = this.caixaDaTinta();
    let [x0, y0, x1, y1] = unirCaixas(this.folhas.map(caixaDe)) ?? caixaDe(f);
    // rolagem: sempre uma tela livre depois do que foi escrito
    if (!this.temFolhas) y1 = Math.max(0, tinta?.[3] ?? 0) + (1.5 * this.h) / c.escala;
    // o que foi escrito ao lado da folha continua ao alcance
    if (tinta) {
      const solta = 40;
      if (tinta[0] < x0 - solta) x0 = tinta[0];
      if (tinta[2] > x1 + solta) x1 = tinta[2];
      if (tinta[1] < y0 - solta) y0 = tinta[1];
      if (tinta[3] > y1 + solta) y1 = tinta[3];
    }
    return limitar(c, [x0, y0, x1, y1], this.w, this.h);
  }

  private paraMundo(x: number, y: number): { x: number; y: number } {
    const c = this.camera;
    const p = { x: c.x + x / c.escala, y: c.y + y / c.escala };
    // movendo a seleção, a ponta pode ir às vizinhas: quem prende é `prenderMovendo`
    if (!this.lateral || this.movendo) return p;
    // abaixo desta folha, em coluna, está a próxima: o traço não pode vazar para ela
    const [x0, y0, x1, y1] = caixaDe(this.folhas[this.daVez]);
    return { x: Math.min(x1, Math.max(x0, p.x)), y: Math.min(y1, Math.max(y0, p.y)) };
  }

  private pousar(x: number, y: number): void {
    this.fora = false;
    if (!this.lateral) return;
    const c = this.camera;
    for (const j of [this.daVez, this.daVez - 1, this.daVez + 1]) {
      const f = this.folhas[j];
      if (!f) continue;
      const d = j === this.daVez ? { x: 0, y: 0 } : vizinha(this.folhas, this.daVez, j, this.w / c.escala);
      const [px, py] = [c.x + d.x + x / c.escala - f.x, c.y + d.y + y / c.escala - f.y];
      if (px < 0 || py < 0 || px > f.largura || py > f.altura) continue;
      if (j !== this.daVez) this.trocarDaVez(j);
      return;
    }
    this.fora = true;
  }

  private parar(): void {
    this.inercia = null;
    if (this.virando) {
      this.camera = this.virando.para;
      this.virando = null;
      this.sujar();
    }
  }

  /** Conta o que foi puxado além do fim; com o bastante, nasce uma folha. */
  private puxar(sobra: number): void {
    if (sobra <= 0.5 || !this.cresce) {
      this.puxado = 0;
      return;
    }
    this.puxado += sobra;
    if (this.puxado < PUXAR) return;
    this.puxado = 0;
    this.definirFolhas(this.folhas.length + 1);
  }

  private arrastar(dx: number, dy: number): void {
    if (this.pena) return;
    const quer = arrastar(this.camera, dx, dy);
    const cabe = this.nosLimites(quer);
    if (!this.lateral) {
      this.puxar((quer.y - cabe.y) * quer.escala);
      this.irPara(quer);
      return;
    }
    // para os lados a folha segue o dedo; `soltar` decide em qual parar
    this.camera = { ...quer, y: cabe.y };
    const f = this.folhas[this.daVez];
    const { escala } = this.camera;
    const meio = (f.x + f.largura / 2 - this.camera.x) * escala;
    const j = this.daVez + (meio < 0 ? 1 : meio > this.w ? -1 : 0);
    if (j !== this.daVez && this.folhas[j]) this.trocarDaVez(j);
    this.desenharMoldura();
    this.sujar();
    this.avisos.mudou();
  }

  private rolar(dx: number, dy: number): void {
    if (!this.lateral) {
      this.parar();
      this.arrastar(dx, dy);
      return;
    }
    if (this.pena) return;
    const deLado = Math.abs(dx) > Math.abs(dy);
    const d = deLado ? -dx : -dy;
    if (this.virando) {
      this.roda.girar(0, performance.now());
      return;
    }
    this.inercia = null;
    const cabe = this.nosLimites(arrastar(this.camera, dx, dy));
    const andou = Math.hypot(cabe.x - this.camera.x, cabe.y - this.camera.y) * cabe.escala;
    if (andou > 0.5) {
      this.irPara(cabe);
      return;
    }
    const lado = this.roda.girar(d, performance.now());
    if (!lado) return;
    if (deLado) this.passarFolha(lado);
    else this.passarRolando(lado);
  }

  private soltar(vx: number, vy: number): void {
    if (this.lateral) {
      const fora = (this.camera.x - this.nosLimites(this.camera).x) * this.camera.escala;
      if (Math.abs(fora) > 1) {
        this.irParaFolha(this.daVez + ladoAoSoltar(fora, vx, this.w));
        return;
      }
    }
    if (Math.hypot(vx, vy) < 0.15) return;
    this.inercia = { vx, vy, t: performance.now() };
    this.pedir();
  }

  // ---- medidas e tema ----

  private medir(e: ResizeObserverEntry): void {
    if (e.contentRect.width < 1 || e.contentRect.height < 1) return; // escondida: vale a medida anterior
    const px = e.devicePixelContentBoxSize?.[0];
    // a folha que ocupava a tela continua ocupando
    const inteira = this.lateral && Math.abs(this.enquadrada().escala / this.camera.escala - 1) < 0.01;
    this.parar();
    this.w = Math.max(1, e.contentRect.width);
    this.h = Math.max(1, e.contentRect.height);
    const primeira = this.seca.largura <= 1;
    this.dpr = px ? px.inlineSize / this.w : devicePixelRatio;
    const [lw, lh] = px
      ? [px.inlineSize, px.blockSize]
      : [Math.round(this.w * this.dpr), Math.round(this.h * this.dpr)];
    if (lw !== this.seca.largura || lh !== this.seca.altura) {
      this.seca.medir(lw, lh);
      this.molhada.medir(lw, lh);
    }
    // um caderno aberto antes da primeira medida ainda não sabia o tamanho da tela
    if (primeira) this.posicionar();
    else if (this.sessao) this.camera = this.lateral && inteira ? this.enquadrada() : this.nosLimites(this.camera);
    this.desenharMoldura();
    // mudar o tamanho apaga o canvas: desenha já, sem um quadro em branco
    this.pintarSeca();
    this.molhadaSuja = true;
    this.pedir();
  }

  private lerTema(): void {
    // página de PDF é papel branco: a tinta sobre ela não pode ser clareada
    const cor = this.temPdf ? "branca" : (this.sessao?.caderno.cor ?? "tema");
    const escuro = cor === "escura" || (cor === "tema" && isDark());
    const nome = escuro ? "--folha-escura" : "--folha-branca";
    this.fundo = {
      papel: this.sessao?.caderno.papel ?? "liso",
      fundo: corDoTema(cor === "tema" ? "--papel" : nome),
      linha: corDoTema(cor === "tema" ? "--papel-linha" : `${nome}-linha`),
      escuro,
    };
    this.mesa = corDoTema("--mesa");
    this.atualizarCursor();
    this.sujar();
  }

  private atualizarCursor(): void {
    const anel = deCor(this.fundo.fundo);
    const { caneta, cor, largura } = estilo();
    const css =
      ferramenta() === "borracha"
        ? cursorDaPonta({ diametro: diametroDaBorracha(), cor: deCor(corDoTema("--accent")), anel, vazada: true })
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

  /** Inércia, zoom suave e troca de folha, no relógio do quadro. */
  private andarSozinha(t: number): void {
    const v = this.virando;
    if (v) {
      const u = Math.min(1, Math.max(0, (t - v.t0) / VIRAR_MS));
      const k = 1 - (1 - u) ** 3;
      const entre = (a: number, b: number) => a + (b - a) * k;
      if (u === 1) this.virando = null;
      this.camera = { ...v.para, x: entre(v.de.x, v.para.x), y: entre(v.de.y, v.para.y) };
      if (this.movendo) this.seguirPonta();
      this.desenharMoldura();
      this.secaSuja = true;
      this.avisos.mudou();
      if (this.virando) this.pedir();
    }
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

  /** `lateral`: a folha da vez e as vizinhas, cada uma com a tinta dela. */
  private cena(p: Pintor, c: Camera, dpr: number, w: number, h: number, lateral = false): void {
    if (!this.pdf) {
      p.comecarCena(this.fundo.fundo);
      p.pintarPapel(c, dpr, this.fundo);
      p.pintarTracos(c, dpr, this.fundo.escuro);
      return;
    }
    p.comecarCena(this.mesa);
    if (!lateral) {
      this.pdf.pintar(c, dpr, w, h, this.fundo);
      p.pintarTracos(c, dpr, this.fundo.escuro);
      this.pdf.pedir();
      return;
    }
    const janela: Caixa = [0, 0, w / c.escala, h / c.escala];
    for (const j of [this.daVez - 1, this.daVez + 1, this.daVez]) {
      const f = this.folhas[j];
      if (!f) continue;
      const d = j === this.daVez ? { x: 0, y: 0 } : vizinha(this.folhas, this.daVez, j, w / c.escala);
      const cj = { x: c.x + d.x, y: c.y + d.y, escala: c.escala };
      const [x0, y0, x1, y1] = caixaDe(f);
      if (!cruzam([x0 - cj.x, y0 - cj.y, x1 - cj.x, y1 - cj.y], janela)) continue;
      const fio = 1 / c.escala;
      p.recortar(cj, dpr, [x0 - fio, y0 - fio, x1 + fio, y1 + fio]);
      this.pdf.pintar(cj, dpr, w, h, this.fundo, j);
      p.pintarTracos(cj, dpr, this.fundo.escuro);
    }
    p.recortar(c, dpr, null);
    this.pdf.pedir();
  }

  /** A folha da vez e as vizinhas, na vista lateral, com a câmera que as põe no lugar. */
  private vistasLaterais(): { c: Camera; f: Caixa; j: number }[] {
    const c = this.camera;
    return [this.daVez - 1, this.daVez + 1, this.daVez]
      .filter((j) => this.folhas[j])
      .map((j) => {
        const d = j === this.daVez ? { x: 0, y: 0 } : vizinha(this.folhas, this.daVez, j, this.w / c.escala);
        return { c: { x: c.x + d.x, y: c.y + d.y, escala: c.escala }, f: caixaDe(this.folhas[j]), j };
      });
  }

  private pintarSeca(): void {
    this.secaSuja = false;
    this.cena(this.seca, this.camera, this.dpr, this.w, this.h, this.lateral);
    this.mostrarTextos();
    const { apagando, movendo, pena } = this;
    for (const t of apagando ? [...apagando.restos.values()].flat() : [])
      this.seca.pintarSolto(t, [t.pts], this.camera, this.dpr, this.fundo.escuro, false);
    if (movendo) {
      const c = { ...this.camera, x: this.camera.x - movendo.dx, y: this.camera.y - movendo.dy };
      for (const t of this.escolha.tracos) this.seca.pintarSolto(t, [t.pts], c, this.dpr, this.fundo.escuro, false);
    }
    // o marca-texto fica por baixo da tinta já no primeiro instante: ele é desenhado na camada seca
    if (pena?.estilo.caneta === "marca")
      this.seca.pintarSolto(this.soltoDaPena(pena), this.partes(pena), this.camera, this.dpr, this.fundo.escuro, false);
  }

  /** No mesmo quadro da tinta: os dois andam juntos. */
  private mostrarTextos(): void {
    const { movendo } = this;
    const vistas = this.lateral ? this.vistasLaterais() : null;
    const [lw, lh] = [this.w / this.camera.escala, this.h / this.camera.escala];
    this.textos.mostrar(
      this.sessao?.doc.textos ?? new Map(),
      (t) => {
        const caixa = caixaDoTexto(t);
        if (movendo && this.escolha.textos.some((x) => x.id === t.id)) return this.camera;
        const v = vistas?.find(({ j }) => ladoDaFolha(this.folhas, j, caixa) === 0);
        const c = vistas ? v?.c : this.camera;
        // o que está sendo movido pode vir de fora da tela
        return c && (movendo || cruzam(caixa, [c.x, c.y, c.x + lw, c.y + lh])) ? c : null;
      },
      this.fundo.escuro,
      movendo && { ids: new Set(this.escolha.textos.map((t) => t.id)), dx: movendo.dx, dy: movendo.dy },
    );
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

  /** O papel é escuro: a tinta escura aparece clareada. */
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
    c = this.nosLimites(c);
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
    this.parar();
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

  private comecar(a: Amostra, apagar: boolean, somando = false): void {
    if (!this.sessao || this.fora) return;
    this.fecharTexto();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const f = ferramenta();
    if (apagar || f === "borracha") {
      this.selecionar(NADA);
      this.apagando = { x: a.x, y: a.y, restos: new Map() };
      this.el.classList.add("apagando");
      this.apagarAte(a);
      return;
    }
    if (f === "texto") {
      this.tocando = { x: a.x, y: a.y };
      return;
    }
    if (f === "laco") {
      if (this.naSelecao(a)) this.pegar(a);
      else {
        this.selecionar(NADA);
        this.laco = [a.x, a.y];
      }
      return;
    }
    if (f === "cursor") {
      this.apontar(a, somando);
      return;
    }
    this.previstas = [];
    this.segurar = 0;
    this.pena = new Pena(estilo(), this.camera.escala, a);
    if (f === "forma") {
      // sem o relógio da caneta parada: a forma vem do arrasto, não de um reconhecimento
      const e = estilo();
      const { raio, alfa } = ponta(e, 0.5, 0, 0);
      this.arrasto = { x: a.x, y: a.y, molde: moldeDaForma({ ...e, id: 0 }, a.x, a.y, raio, alfa), saiu: false };
      return;
    }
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
      if (this.arrasto) {
        if (ultima) this.arrastarForma(ultima);
        return;
      }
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
    } else if (this.area) {
      const a = as[as.length - 1];
      if (!a) return;
      Object.assign(this.area, { ax: a.x, ay: a.y });
      this.desenharMoldura();
    } else if (this.movendo) {
      const a = as[as.length - 1];
      if (!a) return;
      // o tremor de um toque não tira nada do lugar
      const andou = Math.hypot(a.x - this.movendo.x, a.y - this.movendo.y) * this.camera.escala;
      if (!this.movendo.solta && andou < TREMOR) return;
      this.movendo.solta = true;
      const { escala } = this.camera;
      this.ponta = { ...this.ponta, x: (a.x - this.camera.x) * escala, y: (a.y - this.camera.y) * escala };
      this.seguirPonta();
    }
  }

  /** Movendo a seleção: leva-a até a ponta, trocando de folha na vista lateral quando a ponta passa a uma vizinha. */
  private seguirPonta(): void {
    const m = this.movendo;
    if (!m) return;
    if (this.lateral && !this.virando) this.cruzarFolha();
    const { escala } = this.camera;
    const p = { x: this.camera.x + this.ponta.x / escala, y: this.camera.y + this.ponta.y / escala };
    m.dx = p.x - m.x;
    m.dy = p.y - m.y;
    const sel = caixaDaEscolha(this.escolha);
    if (this.lateral && sel) Object.assign(m, prenderNaFolha(sel, m.dx, m.dy, caixaDe(this.folhas[this.daVez])));
    this.desenharMoldura();
    this.sujar();
  }

  /** A ponta entrou numa vizinha à vista, ou esperou na borda da tela: ela passa a ser a folha da vez. */
  private cruzarFolha(): void {
    const { camera: c, ponta } = this;
    const [px, py] = [c.x + ponta.x / c.escala, c.y + ponta.y / c.escala];
    for (const j of [this.daVez - 1, this.daVez + 1]) {
      const f = this.folhas[j];
      if (!f) continue;
      const d = vizinha(this.folhas, this.daVez, j, this.w / c.escala);
      const [x0, y0, x1, y1] = caixaDe(f);
      if (px + d.x >= x0 && px + d.x <= x1 && py + d.y >= y0 && py + d.y <= y1) {
        this.passarMovendo(j, false);
        return;
      }
    }
    const lado = ponta.x < BORDA_MOVER ? -1 : ponta.x > this.w - BORDA_MOVER ? 1 : 0;
    if (!lado || !this.folhas[this.daVez + lado]) {
      clearTimeout(this.ponta.borda);
      this.ponta.borda = 0;
    } else if (!this.ponta.borda)
      this.ponta.borda = window.setTimeout(() => {
        this.ponta.borda = 0;
        const j = this.daVez + lado;
        if (this.movendo && this.lateral && this.folhas[j]) this.passarMovendo(j, true);
      }, ESPERA_BORDA_MS);
  }

  /** A selecionada em mãos muda de folha da vez sem sair do lugar na tela; `levar` leva a câmera até a nova. */
  private passarMovendo(j: number, levar: boolean): void {
    const m = this.movendo;
    if (!m) return;
    const d = vizinha(this.folhas, this.daVez, j, this.w / this.camera.escala);
    this.daVez = j;
    this.camera = { ...this.camera, x: this.camera.x + d.x, y: this.camera.y + d.y };
    // o mesmo ponto da tela, agora com a câmera da nova folha: o deslocamento absorve a diferença
    m.dx += d.x;
    m.dy += d.y;
    if (levar) {
      const f = this.folhas[j];
      const { escala } = this.camera;
      this.virar(
        limitar({ x: f.x + f.largura / 2 - this.w / 2 / escala, y: this.camera.y, escala }, caixaDe(f), this.w, this.h),
      );
    }
    this.secaSuja = true;
    this.sujar();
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

  /** A ferramenta de formas: a forma acompanha a ponta, do ponto em que a caneta encostou. */
  private arrastarForma(a: Amostra): void {
    const g = this.arrasto;
    if (!g) return;
    // o tremor de um toque não cria forma
    if (!g.saiu && Math.hypot(a.x - g.x, a.y - g.y) * this.camera.escala < FORMA_MIN / 4) return;
    g.saiu = true;
    const base = formaDoArrasto(formaEscolhida(), [0, 0], [a.x - g.x, a.y - g.y], formaProporcional() || this.shift);
    if (!base) return;
    this.forma = { base, de: [0, 0], original: g.molde, traco: this.tracar(base, g.molde), solta: true };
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
    const d = diametroDaBorracha();
    const r = d / 2 / this.camera.escala;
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
    this.borracha.style.width = this.borracha.style.height = `${d}px`;
    const [x, y] = [(a.x - this.camera.x) * this.camera.escala, (a.y - this.camera.y) * this.camera.escala];
    this.borracha.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
    if (mudou) this.sujar();
  }

  private terminar(): void {
    const doc = this.sessao?.doc;
    const { pena, forma, apagando, laco, area, movendo, tocando, arrasto } = this;
    this.limparGesto();
    if (!doc) return;
    if (tocando) this.digitarEm(tocando.x, tocando.y);
    else if (pena) {
      // um toque com a ferramenta de formas não deixa nada na folha
      if (!arrasto || forma) this.guardarTraco(doc, pena, forma);
      // a camada seca já desenha o traço no próximo quadro; a molhada o segura até lá, para não piscar
      this.segurar = 2;
      this.molhadaSuja = true;
    } else if (apagando)
      doc.editar(
        [...apagando.restos.keys()].flatMap((id) => doc.tracos.get(id) ?? []),
        [...apagando.restos.values()].flatMap((ps) => numerar(ps, () => doc.novaId())),
      );
    else if (laco) this.selecionarNoLaco(laco);
    else if (area) this.selecionar(somar(area.base, naArea(doc.tracos.values(), doc.textos.values(), cantos(area))));
    else if (movendo) {
      const { dx, dy } = movendo;
      if (dx || dy) {
        const antes = this.escolha;
        const depois = {
          tracos: antes.tracos.map((t) => deslocar(t, dx, dy)),
          textos: antes.textos.map((t) => deslocarTexto(t, dx, dy)),
        };
        this.escolha = depois;
        doc.editar(antes.tracos, depois.tracos, undefined, { antes: antes.textos, depois: depois.textos });
      } else {
        for (const t of this.escolha.tracos) this.seca.por(t);
        if (!movendo.solta && ferramenta() === "cursor") this.tocar(movendo.x, movendo.y, movendo.sob);
      }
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
    if (movendo) for (const t of this.escolha.tracos) this.seca.por(t);
    this.molhadaSuja = true;
    this.sujar();
  }

  private limparGesto(): void {
    this.pena = null;
    this.forma = null;
    this.arrasto = null;
    clearTimeout(this.parada?.relogio);
    this.parada = null;
    this.apagando = null;
    this.el.classList.remove("apagando");
    this.laco = null;
    this.area = null;
    this.movendo = null;
    clearTimeout(this.ponta.borda);
    this.ponta.borda = 0;
    this.tocando = null;
    this.previstas = [];
    this.borracha.hidden = true;
    this.desenharMoldura();
  }

  // ---- texto digitado ----

  /** Num texto que já existe, continua ele; no vazio, começa outro. */
  private digitarEm(x: number, y: number): void {
    const doc = this.sessao?.doc;
    if (!doc) return;
    const ja = textoEm(doc.textos.values(), x, y, 4 / this.camera.escala);
    if (ja) {
      // a barra passa a mostrar os ajustes deste texto, e mudá-los muda ele
      definirTexto({ tamanho: ja.tamanho, cor: ja.cor, negrito: ja.negrito === true });
      this.textos.abrir(ja, false);
    } else {
      const e = estiloTexto();
      const altura = e.tamanho * ENTRELINHA;
      const folha = this.folhas.find((f) => y >= f.y && y <= f.y + f.altura);
      const novo = { id: doc.novaId(), x, y: y - altura / 2, largura: larguraNova(x, folha), altura, texto: "", ...e };
      this.textos.abrir(novo, true);
    }
    this.sujar();
    this.avisos.mudou();
  }

  private guardarTexto(antes: Texto | null, depois: Texto | null): void {
    const doc = this.sessao?.doc;
    if (!doc) return;
    const igual =
      antes &&
      depois &&
      (Object.keys(depois) as (keyof Texto)[]).every((k) => (depois[k] || undefined) === (antes[k] || undefined));
    if (!igual) doc.editar([], [], undefined, { antes: antes ? [antes] : [], depois: depois ? [depois] : [] });
    doc.rascunhar(null);
    this.sujar();
  }

  /** Termina o que está sendo digitado, guardando. */
  fecharTexto(): void {
    this.textos.fechar();
  }

  focarTexto(): void {
    this.textos.focar();
  }

  // ---- seleção ----

  get temSelecao(): boolean {
    return this.escolha.tracos.length + this.escolha.textos.length > 0;
  }

  private get emGesto(): boolean {
    return Boolean(this.pena || this.apagando || this.laco || this.area || this.movendo);
  }

  private naSelecao(p: { x: number; y: number }): boolean {
    const c = caixaDaEscolha(this.escolha);
    const m = 10 / this.camera.escala;
    return c !== null && p.x > c[0] - m && p.x < c[2] + m && p.y > c[1] - m && p.y < c[3] + m;
  }

  private sob(p: { x: number; y: number }): Selecao | null {
    const doc = this.sessao?.doc;
    return doc ? noPonto(doc.tracos.values(), doc.textos.values(), p.x, p.y, ALCANCE / this.camera.escala) : null;
  }

  /** O que está selecionado passa a acompanhar a ponta. */
  private pegar(a: Amostra, sob: Selecao | null = null): void {
    this.movendo = { x: a.x, y: a.y, dx: 0, dy: 0, solta: false, sob };
    for (const t of this.escolha.tracos) this.seca.esconder(t.id);
    this.sujar();
  }

  /** O cursor encostou: pega o que está ali ou, no vazio, começa uma área. */
  private apontar(a: Amostra, somando: boolean): void {
    const sob = this.sob(a);
    if (somando && sob) {
      this.selecionar(somar(this.escolha, sob, true));
      return;
    }
    if (!somando && (sob || this.naSelecao(a))) {
      if (sob && !this.naSelecao(a)) this.selecionar(sob);
      this.pegar(a, sob);
      return;
    }
    if (!somando) this.selecionar(NADA);
    this.area = { x: a.x, y: a.y, ax: a.x, ay: a.y, base: this.escolha };
  }

  /** Um toque do cursor, sem arrastar. O segundo no mesmo lugar pega a linha escrita ou abre o texto. */
  private tocar(x: number, y: number, sob: Selecao | null): void {
    const u = this.ultimoToque;
    const t = performance.now();
    const duplo = t - u.t < DUPLO_MS && Math.hypot(x - u.x, y - u.y) * this.camera.escala < TOQUE;
    this.ultimoToque = { x, y, t: duplo ? -Infinity : t };
    if (duplo && sob?.textos.length) {
      escolher("texto");
      this.digitarEm(x, y);
      return;
    }
    const traco = duplo && sob?.tracos[0];
    const doc = this.sessao?.doc;
    if (traco && doc) this.selecionar({ tracos: linhaDe(doc.tracos.values(), traco), textos: [] });
    else this.selecionar(sob ?? NADA);
  }

  /** O cursor muda sobre o que dá para arrastar. */
  private pairar(e: PointerEvent): void {
    if (ferramenta() !== "cursor" || e.pointerType === "touch" || this.pairando || this.emGesto) return;
    const { clientX, clientY } = e;
    this.pairando = requestAnimationFrame(() => {
      this.pairando = 0;
      const r = this.el.getBoundingClientRect();
      const p = this.paraMundo(clientX - r.left, clientY - r.top);
      this.el.classList.toggle("sobre", this.naSelecao(p) || this.sob(p) !== null);
    });
  }

  private selecionarNoLaco(laco: readonly number[]): void {
    const doc = this.sessao?.doc;
    if (!doc) return;
    const [xs, ys] = [0, 1].map((k) => laco.filter((_, i) => i % 2 === k));
    const vao = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (vao * this.camera.escala < TOQUE) {
      this.selecionar(this.sob({ x: xs[0], y: ys[0] }) ?? NADA);
      return;
    }
    this.selecionar(naArea(doc.tracos.values(), doc.textos.values(), laco));
  }

  get idsDaSelecao(): number[] {
    return this.escolha.tracos.map((t) => t.id);
  }

  selecionar(s: Selecao): void {
    if (s.tracos.length + s.textos.length === 0 && !this.temSelecao) return;
    this.escolha = s;
    this.desenharMoldura();
    this.avisos.mudou();
  }

  selecionarTudo(): void {
    const todos = [...(this.sessao?.doc.tracos.values() ?? [])];
    // na vista lateral só se vê uma folha: não se seleciona o que não aparece
    const f = this.lateral ? caixaDe(this.folhas[this.daVez]) : null;
    const textos = [...(this.sessao?.doc.textos.values() ?? [])];
    this.selecionar({
      tracos: f ? todos.filter((t) => cruzam(t.caixa, f)) : todos,
      textos: f ? textos.filter((t) => cruzam(caixaDoTexto(t), f)) : textos,
    });
  }

  apagarSelecao(): void {
    const { tracos, textos } = this.escolha;
    this.selecionar(NADA);
    this.sessao?.doc.editar(tracos, [], undefined, { antes: textos, depois: [] });
  }

  duplicarSelecao(): void {
    const doc = this.sessao?.doc;
    if (!doc || !this.temSelecao) return;
    const d = 24 / this.camera.escala;
    const copias = [...this.escolha.tracos].sort((a, b) => a.id - b.id).map((t) => deslocar(t, d, d, doc.novaId()));
    const textos = this.escolha.textos.map((t) => deslocarTexto(t, d, d, doc.novaId()));
    doc.editar([], copias, undefined, { antes: [], depois: textos });
    this.selecionar({ tracos: copias, textos });
  }

  pintarSelecao(cor: number): void {
    const { tracos, textos } = this.escolha;
    const novos = tracos.map((t) => ({ ...t, cor }));
    const depois = textos.map((t) => ({ ...t, cor }));
    this.sessao?.doc.editar(tracos, novos, undefined, { antes: textos, depois });
  }

  private desenharMoldura(): void {
    const { camera: c, movendo } = this;
    const laco = this.laco ?? (this.area && cantos(this.area));
    const forma = (nome: string, attrs: Record<string, string | number>) => {
      const e = document.createElementNS("http://www.w3.org/2000/svg", nome);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      return e;
    };
    const itens: SVGElement[] = [];
    // na vista lateral, cada folha tem a sua câmera, e só a tinta dela aparece nela
    const vistas = this.achados.caixas.length === 0 ? [] : this.lateral ? this.vistasLaterais() : [{ c, f: null }];
    for (const v of vistas) {
      const janela: Caixa = [v.c.x, v.c.y, v.c.x + this.w / c.escala, v.c.y + this.h / c.escala];
      this.achados.caixas.forEach((a, i) => {
        if (!cruzam(a, janela) || (v.f && !cruzam(a, v.f))) return;
        itens.push(
          forma("rect", {
            x: (a[0] - v.c.x) * c.escala - 3,
            y: (a[1] - v.c.y) * c.escala - 3,
            width: (a[2] - a[0]) * c.escala + 6,
            height: (a[3] - a[1]) * c.escala + 6,
            rx: 4,
            class: i === this.achados.atual ? "achado atual" : "achado",
          }),
        );
      });
    }
    if (laco) {
      let pts = "";
      for (let i = 0; i < laco.length; i += 2)
        pts += `${((laco[i] - c.x) * c.escala).toFixed(1)},${((laco[i + 1] - c.y) * c.escala).toFixed(1)} `;
      itens.push(forma("polygon", { points: pts, class: "laco" }));
    }
    const s = caixaDaEscolha(this.escolha);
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
    const tinta = this.caixaDaTinta();
    const caixa = f ? ([f.x, f.y, f.x + f.largura, f.y + (f.largura * h) / w] as const) : tinta;
    if (!caixa) return null;
    const c = enquadrar(caixa, w / 2, h / 2, f ? 0 : 14, 2);
    const img = this.seca.fotografar(w, h, () => this.cena(this.seca, c, 2, w / 2, h / 2));
    this.sujar(); // a cena pediu blocos para a miniatura: refaz a lista para o que está na tela
    const tela = new OffscreenCanvas(w, h);
    const g = tela.getContext("2d");
    g?.putImageData(img, 0, 0);
    if (g) this.textos.desenharEm(g, doc.textos.values(), c, 2);
    const blob = await tela.convertToBlob({ type: "image/webp", quality: 0.85 });
    return new Uint8Array(await blob.arrayBuffer());
  }
}
