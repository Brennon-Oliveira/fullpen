import { getCommand, isEnabled, runCommand, shortcutOf } from "../commands";
import { type MenuSpec, resolveMenu } from "../menubar";
import { filtrar } from "../menus-movel";
import { naMovel } from "../movel";
import { showMenu, showMenuAt } from "../popup";
import { readSetting, writeSetting } from "../prefs";
import { t } from "../texto";
import {
  aplicarOrdem,
  encaixar,
  ITENS_FIXOS,
  itemDeFerramenta,
  type Layout,
  layoutPadrao,
  lerLayout,
  limitar,
} from "./barra-layout";
import { type AlvoPersonalizar, abrirPersonalizar } from "./barra-personalizar";
import {
  ajeitaFormas,
  aoMudarFerramenta,
  CORES,
  CORES_MARCA,
  corAtual,
  corNaTela,
  definirCor,
  diametroDaBorracha,
  estilo,
  estiloTexto,
  FERRAMENTAS,
  favoritaNaMao,
  favoritas,
  ferramenta,
  moverFavorita,
  nivelDaLargura,
  soCaneta,
  temOpcoes,
  tirarFavorita,
  usarFavorita,
} from "./ferramentas";
import { botaoIcone, type Icone } from "./icones";
import { abrirOpcoes, fecharOpcoes, opcoesAbertas } from "./opcoes";
import { ligarReordenacao } from "./reordenar-toque";
import { abrirSeletor, fecharSeletor, seletorAberto } from "./seletor-cor";

const CHAVE_LAYOUT = "barra";
const ITENS_VALIDOS: ReadonlySet<string> = new Set([...ITENS_FIXOS, ...FERRAMENTAS.map(itemDeFerramenta)]);

const hex = (cor: number) => `#${cor.toString(16).padStart(6, "0")}`;

/** O que a barra precisa saber da folha. */
export interface EstadoFolha {
  readonly escala: number;
  readonly escuro: boolean;
  readonly temSelecao: boolean;
  /** Folha da vez e total; `null` fora de um caderno de folhas. */
  readonly posicao: { folha: number; total: number } | null;
  readonly lateral: boolean;
  pintarSelecao(cor: number): void;
  /** Devolve o teclado ao texto que está sendo digitado, se houver. */
  focarTexto(): void;
}

/** Botão que roda um comando do registro: dica, atalho e "desabilitado" vêm de lá. */
function deComando(ic: Icone, id: string): HTMLButtonElement {
  const tecla = shortcutOf(id);
  const b = botaoIcone(ic, `${getCommand(id)?.label() ?? id}${tecla ? ` (${tecla})` : ""}`, () => void runCommand(id));
  b.dataset.comando = id;
  return b;
}

const separador = () => {
  const s = document.createElement("span");
  s.className = "sep";
  return s;
};

export const MENU_MAIS: MenuSpec[] = [
  {
    label: () => t("menu.view.papel"),
    items: ["pontilhado", "pautado", "quadriculado", "liso"].map((p) => ({ command: `papel.${p}` })),
  },
  {
    label: () => t("menu.view.corPapel"),
    items: ["branca", "escura", "tema"].map((c) => ({ command: `cor-papel.${c}` })),
  },
  { command: "caderno.procurar" },
  { command: "folha.lateral" },
  { command: "folha.acrescentar" },
  { command: "folha.excluir" },
  "sep",
  { command: "folha.dedo" },
  { command: "folha.so-caneta" },
  { command: "folha.diagnostico-caneta" },
  { command: "barra.personalizar" },
  "sep",
  { command: "folha.tudo" },
  { command: "caderno.exportar-pdf" },
  { command: "caderno.exportar-imagem" },
  { command: "caderno.renomear" },
  { command: "aba.mover" },
];

/** A barra de ferramentas que flutua sobre a folha, a da seleção e o zoom. */
export class Barra {
  readonly el = document.createElement("div");
  readonly zoom = document.createElement("div");
  private readonly cores = document.createElement("div");
  private readonly favoritas = document.createElement("div");
  /** O tamanho da ferramenta na mão, em número. Abre as opções dela. */
  private readonly tamanho = document.createElement("button");
  private readonly selecao = document.createElement("div");
  private readonly porcento: HTMLButtonElement;
  private readonly paginas = document.createElement("div");
  private readonly posicao = document.createElement("span");
  private readonly lado = deComando("lateral", "folha.lateral");
  private readonly formas = deComando("formas", "folha.formas");
  private readonly cadeado = deComando("cadeado", "folha.so-caneta");
  private ultimoEscuro: boolean | null = null;
  private layout: Layout = lerLayout(
    readSetting<unknown>(CHAVE_LAYOUT, null, (_v): _v is unknown => true),
    naMovel(),
    ITENS_VALIDOS,
  );

  constructor(private readonly folha: EstadoFolha) {
    this.el.className = "barra";
    this.cores.className = "grupo";
    this.favoritas.className = "grupo favoritas";
    this.tamanho.type = "button";
    this.tamanho.className = "tamanho";
    this.tamanho.title = t("cadernos.tamanhoDica");
    this.tamanho.addEventListener("mousedown", (e) => e.preventDefault());
    this.tamanho.addEventListener("click", () => this.alternarOpcoes());
    this.selecao.className = "grupo";
    this.selecao.append(
      deComando("texto", "folha.converter"),
      deComando("duplicar", "folha.duplicar"),
      deComando("lixeira", "folha.apagar"),
      separador(),
    );
    const mais = botaoIcone("mais", t("cadernos.mais"), (b) =>
      showMenu(b, resolveMenu(naMovel() ? filtrar(MENU_MAIS) : MENU_MAIS), "below"),
    );
    const desfazer = deComando("desfazer", "folha.desfazer");
    const refazer = deComando("refazer", "folha.refazer");
    this.el.append(
      ...FERRAMENTAS.map((f) => {
        const id = `ferramenta.${f}`;
        const tecla = shortcutOf(id);
        // já na mão, o clique abre as opções dela
        const b = botaoIcone(f, `${getCommand(id)?.label()}${tecla ? ` (${tecla})` : ""}`, () => {
          if (ferramenta() === f && temOpcoes(f)) this.alternarOpcoes();
          else void runCommand(id);
        });
        b.dataset.comando = id;
        b.dataset.ferramenta = f;
        b.dataset.item = itemDeFerramenta(f);
        return b;
      }),
      separador(),
      this.formas,
      this.cadeado,
      separador(),
      this.selecao,
      this.cores,
      this.tamanho,
      separador(),
      this.favoritas,
      desfazer,
      refazer,
      mais,
    );
    mais.classList.add("mais");
    this.formas.dataset.item = "formas";
    this.cadeado.dataset.item = "cadeado";
    this.cores.dataset.item = "cores";
    this.tamanho.dataset.item = "tamanho";
    this.favoritas.dataset.item = "favoritas";
    desfazer.dataset.item = "desfazer";
    refazer.dataset.item = "desfazer";
    const alca = botaoIcone("alca", t("cadernos.barra.alca"), () => {});
    alca.classList.add("alca");
    this.el.prepend(alca);
    this.ligarAlca(alca);
    this.ordenarFerramentas();
    // segurar e arrastar: as favoritas e as ferramentas trocam de lugar, sempre dentro do próprio grupo
    ligarReordenacao({
      container: this.favoritas,
      itens: () => [...this.favoritas.querySelectorAll<HTMLElement>(".bi")],
      aoSoltar: (de, para) => moverFavorita(de, para),
    });
    ligarReordenacao({
      container: this.el,
      itens: () => this.botoesFerramenta(),
      // o botão já seguiu o dedo: grava a ordem como ficou na tela
      aoSoltar: () =>
        this.mudarLayout({ ...this.layout, ordem: this.botoesFerramenta().map((b) => b.dataset.ferramenta ?? "") }),
    });
    this.zoom.className = "zoom-folha";
    const botao = (texto: string, id: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = texto;
      b.title = getCommand(id)?.label() ?? id;
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => void runCommand(id));
      return b;
    };
    this.porcento = botao("100%", "folha.zoom-real");
    this.porcento.className = "porcento";
    this.paginas.className = "paginas";
    this.posicao.className = "posicao";
    this.paginas.append(
      this.lado,
      botao("‹", "folha.anterior"),
      this.posicao,
      botao("›", "folha.proxima"),
      separador(),
    );
    this.zoom.append(this.paginas, botao("−", "folha.zoom-menos"), this.porcento, botao("+", "folha.zoom-mais"));
    aoMudarFerramenta(() => this.redesenhar());
    this.redesenhar();
    // a barra só ganha pai depois do construtor; ao girar a tela, a flutuante volta para dentro
    queueMicrotask(() => {
      const area = this.el.parentElement;
      if (area) new ResizeObserver(() => this.aplicar()).observe(area);
    });
  }

  /** Para o diálogo "Personalizar a barra". */
  personalizar(): void {
    const alvo: AlvoPersonalizar = {
      layout: () => this.layout,
      mudar: (l) => this.mudarLayout(l),
      restaurar: () => this.mudarLayout(layoutPadrao(naMovel())),
    };
    abrirPersonalizar(alvo);
  }

  private mudarLayout(l: Layout): void {
    this.layout = l;
    writeSetting(CHAVE_LAYOUT, l);
    this.aplicar();
  }

  private areaTamanho() {
    const a = this.el.parentElement?.getBoundingClientRect();
    return a ? { largura: a.width, altura: a.height } : null;
  }

  private botoesFerramenta(): HTMLElement[] {
    return [...this.el.querySelectorAll<HTMLElement>(":scope > [data-ferramenta]")];
  }

  /** Põe os botões das ferramentas na ordem escolhida (`Layout.ordem`); só mexe se mudou. */
  private ordenarFerramentas(): void {
    const botoes = this.botoesFerramenta();
    const ultimo = botoes[botoes.length - 1];
    if (!ultimo) return;
    const quer = aplicarOrdem(FERRAMENTAS, this.layout.ordem);
    if (quer.every((f, i) => botoes[i]?.dataset.ferramenta === f)) return;
    const depois = ultimo.nextSibling;
    for (const f of quer) {
      const b = botoes.find((x) => x.dataset.ferramenta === f);
      if (b) this.el.insertBefore(b, depois);
    }
  }

  /** Põe a barra onde o layout manda e esconde o que a pessoa tirou. */
  private aplicar(): void {
    const l = this.layout;
    this.ordenarFerramentas();
    this.el.dataset.pos = l.modo;
    this.zoom.dataset.barra = l.modo;
    for (const el of this.el.querySelectorAll<HTMLElement>("[data-item]"))
      el.classList.toggle("oculto", l.ocultos.includes(el.dataset.item ?? ""));
    this.ajeitarSeparadores();
    if (l.modo !== "flutuante") {
      this.el.style.left = "";
      this.el.style.top = "";
      return;
    }
    const area = this.areaTamanho();
    const b = this.el.getBoundingClientRect();
    const p = area ? limitar(l.x, l.y, { largura: b.width, altura: b.height }, area) : l;
    this.el.style.left = `${p.x}px`;
    this.el.style.top = `${p.y}px`;
  }

  /** Esconde separador que ficou no começo, no fim ou colado em outro (os itens ao redor sumiram). */
  private ajeitarSeparadores(): void {
    const filhos = [...this.el.children].filter((e) => !e.classList.contains("alca"));
    for (const e of filhos) if (e.classList.contains("sep")) e.classList.remove("oculto");
    const visivel = (e: Element) => !e.classList.contains("oculto") && !(e as HTMLElement).hidden;
    let anterior: Element | null = null;
    for (const e of filhos) {
      if (!visivel(e)) continue;
      if (e.classList.contains("sep") && (anterior === null || anterior.classList.contains("sep")))
        e.classList.add("oculto");
      else anterior = e;
    }
    // sem nada depois, o último separador também sai
    if (anterior?.classList.contains("sep")) anterior.classList.add("oculto");
  }

  /** Segurar a alça e arrastar: a barra segue o dedo; perto de uma borda, encaixa nela ao soltar. */
  private ligarAlca(alca: HTMLElement): void {
    alca.addEventListener("pointerdown", (e) => {
      const area = this.el.parentElement;
      if (!area || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault();
      alca.setPointerCapture(e.pointerId);
      const ar = area.getBoundingClientRect();
      const tam = { largura: ar.width, altura: ar.height };
      const ponto = (ev: PointerEvent) => ({ x: ev.clientX - ar.left, y: ev.clientY - ar.top });
      this.el.classList.add("arrastando");
      const mover = (ev: PointerEvent) => {
        const { x, y } = ponto(ev);
        area.dataset.alvo = encaixar(x, y, tam);
        // a barra vira flutuante enquanto anda, com a alça debaixo do dedo
        this.layout = { ...this.layout, modo: "flutuante", x: x - 20, y: y - 20 };
        this.aplicar();
      };
      const fim = (ev: PointerEvent) => {
        alca.removeEventListener("pointermove", mover);
        alca.removeEventListener("pointerup", fim);
        alca.removeEventListener("pointercancel", fim);
        this.el.classList.remove("arrastando");
        delete area.dataset.alvo;
        const { x, y } = ponto(ev);
        const modo = encaixar(x, y, tam);
        const b = this.el.getBoundingClientRect();
        const p = limitar(x - 20, y - 20, { largura: b.width, altura: b.height }, tam);
        this.mudarLayout({ ...this.layout, modo, x: p.x, y: p.y });
      };
      alca.addEventListener("pointermove", mover);
      alca.addEventListener("pointerup", fim);
      alca.addEventListener("pointercancel", fim);
    });
  }

  /** Abre as opções da ferramenta na mão; abertas, fecha. */
  alternarOpcoes(): void {
    if (opcoesAbertas()) {
      fecharOpcoes();
      return;
    }
    const f = ferramenta();
    const area = this.el.parentElement;
    const ancora = this.el.querySelector<HTMLElement>(`[data-ferramenta="${f}"]`);
    if (area && ancora && temOpcoes(f)) abrirOpcoes(ancora, area, this.layout.modo, () => this.folha.focarTexto());
  }

  /** Barato: roda a cada movimento da folha. */
  atualizar(): void {
    const texto = `${Math.round(this.folha.escala * 100)}%`;
    if (this.porcento.textContent !== texto) this.porcento.textContent = texto;
    const p = this.folha.posicao;
    if (this.paginas.hidden !== (p === null)) this.paginas.hidden = p === null;
    const onde = p ? `${p.folha} / ${p.total}` : "";
    if (this.posicao.textContent !== onde) this.posicao.textContent = onde;
    const { lateral } = this.folha;
    if (this.lado.classList.contains("ativo") !== lateral) {
      this.lado.classList.toggle("ativo", lateral);
      this.lado.setAttribute("aria-pressed", String(lateral));
    }
    for (const b of this.el.querySelectorAll<HTMLButtonElement>("[data-comando]")) {
      const desligado = !isEnabled(b.dataset.comando ?? "");
      if (b.disabled !== desligado) b.disabled = desligado;
    }
    if (this.selecao.hidden === this.folha.temSelecao) {
      this.selecao.hidden = !this.folha.temSelecao;
      this.ajeitarSeparadores();
    }
    if (this.ultimoEscuro !== this.folha.escuro) this.redesenhar();
  }

  private redesenhar(): void {
    this.ultimoEscuro = this.folha.escuro;
    this.selecao.hidden = !this.folha.temSelecao;
    const e = estilo();
    const marcar = (b: HTMLElement, ativo: boolean) => {
      b.classList.toggle("ativo", ativo);
      b.setAttribute("aria-pressed", String(ativo));
    };
    for (const b of this.el.querySelectorAll<HTMLElement>("[data-ferramenta]"))
      marcar(b, b.dataset.ferramenta === ferramenta());
    marcar(this.formas, ajeitaFormas());
    marcar(this.cadeado, soCaneta());
    const pintar = (cor: number) => {
      if (this.folha.temSelecao) this.folha.pintarSelecao(cor);
      else definirCor(cor);
    };
    const texto = ferramenta() === "texto";
    const marca = e.caneta === "marca" && !texto;
    const atual = corAtual();
    const paleta: readonly number[] = marca ? CORES_MARCA : CORES;
    const amostra = (cor: number) => hex(marca ? cor : corNaTela(cor, this.folha.escuro));
    const outra = document.createElement("button");
    outra.type = "button";
    outra.className = "cor outra";
    outra.title = t("cadernos.outraCor");
    outra.setAttribute("aria-label", t("cadernos.outraCor"));
    outra.classList.toggle("ativo", !paleta.includes(atual));
    if (!paleta.includes(atual)) outra.style.setProperty("--cor-outra", hex(atual));
    outra.addEventListener("mousedown", (ev) => ev.preventDefault());
    outra.addEventListener("click", () => {
      if (seletorAberto()) {
        fecharSeletor();
        return;
      }
      const area = this.el.parentElement;
      if (area) abrirSeletor(outra, area, this.layout.modo, corAtual(), pintar);
    });
    this.cores.replaceChildren(
      ...paleta.map((cor) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = cor === atual ? "cor ativo" : "cor";
        b.style.backgroundColor = amostra(cor);
        b.title = t("cadernos.cor", { hex: hex(cor) });
        b.setAttribute("aria-label", b.title);
        b.setAttribute("aria-pressed", String(cor === atual));
        b.addEventListener("mousedown", (ev) => ev.preventDefault());
        b.addEventListener("click", () => pintar(cor));
        return b;
      }),
      outra,
    );
    this.redesenharTamanho();
    this.redesenharFavoritas();
    this.aplicar();
  }

  private redesenharTamanho(): void {
    const f = ferramenta();
    this.tamanho.hidden = !temOpcoes(f);
    const e = estilo();
    const n =
      f === "texto"
        ? Math.round(estiloTexto().tamanho)
        : f === "borracha"
          ? nivelDaLargura(f, diametroDaBorracha())
          : nivelDaLargura(e.caneta, e.largura);
    this.tamanho.textContent = String(n);
    this.tamanho.setAttribute("aria-label", `${t("cadernos.tamanhoDica")}: ${n}`);
  }

  private redesenharFavoritas(): void {
    const naMao = favoritaNaMao();
    const botoes = favoritas().map((f, i) => {
      const nome = `${t(`commands.cadernos.ferramenta.${f.caneta}`)}, ${nivelDaLargura(f.caneta, f.largura)}`;
      const b = botaoIcone(f.caneta, nome, () => usarFavorita(f));
      b.classList.toggle("ativo", i === naMao);
      b.setAttribute("aria-pressed", String(i === naMao));
      const tinta = document.createElement("span");
      tinta.className = "tinta";
      tinta.style.backgroundColor = hex(f.caneta === "marca" ? f.cor : corNaTela(f.cor, this.folha.escuro));
      b.append(tinta);
      b.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        showMenuAt(ev.clientX, ev.clientY, [{ label: t("cadernos.tirarFavorita"), action: () => tirarFavorita(i) }]);
      });
      return b;
    });
    this.favoritas.replaceChildren(...botoes, ...(botoes.length ? [separador()] : []));
  }
}
