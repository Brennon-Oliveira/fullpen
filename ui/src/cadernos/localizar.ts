import type { Lugar, Pesquisa } from "../api";
import { t } from "../texto";
import { botaoIcone } from "./icones";
import type { Caixa } from "./traco";

export interface AcoesLocalizar {
  /** `null`: não há caderno aberto. */
  procurar(consulta: string): Promise<Pesquisa | null>;
  /** `ir`: leva a folha até o da vez. */
  realcar(caixas: readonly Caixa[], atual: number, ir: boolean): void;
  falhou(err: unknown): void;
}

/** Onde continuar quando a lista muda: o lugar mais perto do que estava na vez. */
export function maisPerto(lugares: readonly Lugar[], antes: Lugar | undefined): number {
  if (!antes || lugares.length === 0) return lugares.length ? 0 : -1;
  let melhor = 0;
  let menor = Infinity;
  lugares.forEach((l, i) => {
    const d = Math.hypot(l.caixa[0] - antes.caixa[0], l.caixa[1] - antes.caixa[1]);
    if (d < menor) [melhor, menor] = [i, d];
  });
  return melhor;
}

/** A procura dentro do caderno aberto, com os trechos realçados na própria letra. */
export class Localizar {
  readonly el = document.createElement("div");
  private readonly input = document.createElement("input");
  private readonly conta = document.createElement("span");
  private lugares: Lugar[] = [];
  private atual = -1;
  private espera: ReturnType<typeof setTimeout> | undefined;
  private pedido = 0;

  constructor(private readonly acoes: AcoesLocalizar) {
    this.el.className = "localizar";
    this.el.setAttribute("role", "search");
    this.el.hidden = true;
    this.input.placeholder = t("cadernos.procurarAqui");
    this.input.setAttribute("aria-label", t("cadernos.procurarAqui"));
    this.input.addEventListener("input", () => {
      clearTimeout(this.espera);
      this.espera = setTimeout(() => this.buscar(undefined, true), 150);
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      // sem modificador, o teclado do app não age num campo: F3 é tratado aqui
      if (e.key === "Enter" || e.key === "F3") this.andar(e.shiftKey ? -1 : 1);
      else if (e.key === "Escape") this.fechar();
      else return;
      e.preventDefault();
    });
    this.conta.className = "muted";
    this.conta.setAttribute("role", "status");
    this.el.append(
      this.input,
      this.conta,
      botaoIcone("acima", t("commands.cadernos.acharAnterior"), () => this.andar(-1)),
      botaoIcone("abaixo", t("commands.cadernos.acharProximo"), () => this.andar(1)),
      botaoIcone("fechar", t("cadernos.fecharProcura"), () => this.fechar()),
    );
  }

  get aberto(): boolean {
    return !this.el.hidden;
  }

  /** Sem `consulta`, volta à última. `lugar`: em qual resultado começar. */
  abrir(consulta?: string, lugar = 0): void {
    const jaAberto = this.aberto;
    this.el.hidden = false;
    if (consulta !== undefined) this.input.value = consulta;
    this.input.focus();
    this.input.select();
    if (consulta !== undefined || !jaAberto) this.buscar(lugar, true);
  }

  fechar(): void {
    if (!this.aberto) return;
    clearTimeout(this.espera);
    this.pedido++;
    this.el.hidden = true;
    this.input.blur();
    this.lugares = [];
    this.atual = -1;
    this.acoes.realcar([], -1, false);
  }

  /** A escrita foi lida de novo: atualiza os realces sem tirar a pessoa do lugar. */
  refazer(): void {
    if (this.aberto) this.buscar(undefined, false);
  }

  andar(lado: -1 | 1): void {
    const n = this.lugares.length;
    if (n === 0) return;
    this.atual = (this.atual + lado + n) % n;
    this.mostrar(true);
  }

  private buscar(lugar: number | undefined, ir: boolean): void {
    clearTimeout(this.espera);
    const meu = ++this.pedido;
    const consulta = this.input.value.trim();
    if (!consulta) {
      this.lugares = [];
      this.atual = -1;
      this.mostrar(false);
      this.conta.textContent = "";
      return;
    }
    this.acoes
      .procurar(consulta)
      .then((p) => {
        if (!p || meu !== this.pedido) return;
        const antes = this.lugares[this.atual];
        this.lugares = p.achados[0]?.lugares ?? [];
        this.atual = lugar !== undefined && lugar < this.lugares.length ? lugar : maisPerto(this.lugares, antes);
        this.mostrar(ir);
        if (this.lugares.length) return;
        if (!p.disponivel) this.conta.textContent = t("cadernos.soTitulos");
        else if (p.faltam) this.conta.textContent = t("cadernos.lendo");
      })
      .catch((err) => this.acoes.falhou(err));
  }

  private mostrar(ir: boolean): void {
    const n = this.lugares.length;
    this.conta.textContent = n ? t("cadernos.resultado", { i: this.atual + 1, n }) : t("cadernos.nadaEncontrado");
    this.acoes.realcar(
      this.lugares.map((l) => l.caixa),
      this.atual,
      ir,
    );
  }
}
