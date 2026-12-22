import type { TabState } from "../tab-state";
import { attachTabDrag, type DragHooks, insertionIndex } from "../tabdrag";
import { t } from "../texto";
import { botaoIcone } from "./icones";

export interface AcoesAbas {
  ativar(id: string | null): void;
  fechar(id: string): void;
  nova(): void;
  renomear(id: string): void;
  arrasto: DragHooks;
}

/** A barra de abas: a biblioteca, um caderno por aba e o botão de caderno novo. */
export class BarraAbas {
  readonly el = document.createElement("div");
  private readonly tira = document.createElement("div");
  private readonly inicio: HTMLButtonElement;

  constructor(private readonly acoes: AcoesAbas) {
    this.el.className = "abas";
    this.tira.className = "tira";
    this.tira.setAttribute("role", "tablist");
    this.inicio = botaoIcone("biblioteca", t("cadernos.biblioteca"), () => acoes.ativar(null));
    this.el.append(
      this.inicio,
      this.tira,
      botaoIcone("adicionar", t("cadernos.novo"), () => acoes.nova()),
    );
    attachTabDrag(this.tira, acoes.arrasto);
    this.tira.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && e.deltaX === 0) this.tira.scrollLeft += e.deltaY;
    });
  }

  mostrar(abas: readonly TabState[], ativa: string | null): void {
    this.inicio.classList.toggle("ativo", ativa === null);
    this.inicio.setAttribute("aria-pressed", String(ativa === null));
    this.tira.replaceChildren(
      ...abas.map((a) => {
        const el = document.createElement("div");
        el.className = a.id === ativa ? "tab ativo" : "tab";
        el.dataset.id = a.id;
        el.tabIndex = 0;
        el.title = a.title;
        el.setAttribute("role", "tab");
        el.setAttribute("aria-selected", String(a.id === ativa));
        const nome = document.createElement("span");
        nome.className = "tab-nome";
        nome.textContent = a.title;
        const x = botaoIcone("fechar", t("cadernos.fecharAba", { nome: a.title }), () => this.acoes.fechar(a.id));
        x.classList.add("close");
        x.tabIndex = -1;
        x.addEventListener("click", (e) => e.stopPropagation());
        el.append(nome, x);
        el.addEventListener("click", () => this.acoes.ativar(a.id));
        el.addEventListener("dblclick", () => this.acoes.renomear(a.id));
        el.addEventListener("auxclick", (e) => e.button === 1 && this.acoes.fechar(a.id));
        el.addEventListener("keydown", (e) => {
          if (e.target === el && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            this.acoes.ativar(a.id);
          }
        });
        return el;
      }),
    );
    this.tira.querySelector(".ativo")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  /** O ponto (px da janela) está sobre a barra? */
  contem(x: number, y: number): boolean {
    const r = this.el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top - 12 && y <= r.bottom + 12;
  }

  /** Mostra onde a aba vinda de outra janela entraria e devolve a posição. */
  espaco(x: number, titulo: string): number {
    this.semEspaco();
    const abas = [...this.tira.querySelectorAll<HTMLElement>(".tab")];
    const i = insertionIndex(
      abas.map((a) => {
        const r = a.getBoundingClientRect();
        return r.left + r.width / 2;
      }),
      x,
    );
    const g = document.createElement("div");
    g.className = "tab ghost";
    const nome = document.createElement("span");
    nome.className = "tab-nome";
    nome.textContent = titulo;
    g.append(nome);
    this.tira.insertBefore(g, abas[i] ?? null);
    return i;
  }

  semEspaco(): void {
    this.tira.querySelector(".ghost")?.remove();
  }
}
