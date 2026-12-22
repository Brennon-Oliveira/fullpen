import { getCommand, isEnabled, runCommand, shortcutOf } from "../commands";
import { type MenuSpec, resolveMenu } from "../menubar";
import { showMenu, showMenuAt } from "../popup";
import { t } from "../texto";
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
  nivelDaLargura,
  temOpcoes,
  tirarFavorita,
  usarFavorita,
} from "./ferramentas";
import { botaoIcone, type Icone } from "./icones";
import { abrirOpcoes, fecharOpcoes, opcoesAbertas } from "./opcoes";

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
  private ultimoEscuro: boolean | null = null;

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
        return b;
      }),
      separador(),
      this.formas,
      separador(),
      this.selecao,
      this.cores,
      this.tamanho,
      separador(),
      this.favoritas,
      deComando("desfazer", "folha.desfazer"),
      deComando("refazer", "folha.refazer"),
      botaoIcone("mais", t("cadernos.mais"), (b) => showMenu(b, resolveMenu(MENU_MAIS))),
    );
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
    if (area && ancora && temOpcoes(f)) abrirOpcoes(ancora, area, () => this.folha.focarTexto());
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
    if (this.selecao.hidden === this.folha.temSelecao) this.selecao.hidden = !this.folha.temSelecao;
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
    const pintar = (cor: number) => {
      if (this.folha.temSelecao) this.folha.pintarSelecao(cor);
      else definirCor(cor);
    };
    const texto = ferramenta() === "texto";
    const marca = e.caneta === "marca" && !texto;
    const atual = corAtual();
    const paleta: readonly number[] = marca ? CORES_MARCA : CORES;
    const amostra = (cor: number) => hex(marca ? cor : corNaTela(cor, this.folha.escuro));
    const outra = document.createElement("input");
    outra.type = "color";
    outra.className = "cor";
    outra.title = t("cadernos.outraCor");
    outra.setAttribute("aria-label", t("cadernos.outraCor"));
    outra.value = hex(atual);
    outra.classList.toggle("ativo", !paleta.includes(atual));
    outra.addEventListener("change", () => pintar(Number.parseInt(outra.value.slice(1), 16)));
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
