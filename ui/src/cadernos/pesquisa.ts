import type { Achado, Caderno, Pasta, Pesquisa } from "../api";
import { t } from "../texto";
import { icone } from "./icones";
import { nomeDe, quando } from "./nomes";

export interface AcoesPesquisa {
  procurar(consulta: string): Promise<Pesquisa>;
  abrir(c: Caderno): void;
  irPara(c: Caderno, consulta: string, lugar: number): void;
  /** As pastas que casam com a consulta. */
  pastas(consulta: string): Pasta[];
  /** O nome da pasta com os das que a contêm. Vazio: a raiz. */
  caminho(pasta: string | null): string;
  pastaDe(c: Caderno): string | null;
  abrirPasta(id: string): void;
  /** Há uma pesquisa à vista no lugar dos cadernos. */
  ativa(sim: boolean): void;
  falhou(err: unknown): void;
}

/** Linhas mostradas por caderno. */
export const LINHAS = 3;

/** Uma linha por trecho, sem repetir a que tem o termo duas vezes: `[índice do lugar, linha]`. */
export function linhasDe(a: Achado): [number, string][] {
  const out: [number, string][] = [];
  a.lugares.forEach((l, i) => {
    if (i === 0 || a.lugares[i - 1].linha !== l.linha) out.push([i, l.linha]);
  });
  return out;
}

/** O que falta para o resultado ser completo, em texto. Vazio: nada. */
export function ressalva(p: Pesquisa): string {
  if (!p.disponivel) return t("cadernos.soTitulos");
  if (p.faltam === 0) return "";
  return p.faltam === 1 ? t("cadernos.faltaLerUm") : t("cadernos.faltaLer", { n: p.faltam });
}

/** A pesquisa da biblioteca: o campo do cabeçalho e, no lugar dos cartões, os resultados. */
export class PesquisaNosCadernos {
  readonly campo = document.createElement("label");
  readonly el = document.createElement("div");
  private readonly input = document.createElement("input");
  private espera: ReturnType<typeof setTimeout> | undefined;
  private pedido = 0;

  constructor(private readonly acoes: AcoesPesquisa) {
    this.campo.className = "campo-procura";
    this.input.type = "search";
    this.input.placeholder = t("cadernos.procurar");
    this.input.setAttribute("aria-label", t("cadernos.procurar"));
    this.input.addEventListener("input", () => {
      clearTimeout(this.espera);
      this.espera = setTimeout(() => this.refazer(), this.consulta ? 150 : 0);
    });
    this.campo.append(icone("procurar"), this.input);
    this.el.className = "resultados";
    this.el.setAttribute("aria-live", "polite");
    this.el.hidden = true;
  }

  private get consulta(): string {
    return this.input.value.trim();
  }

  focar(): void {
    this.input.focus();
    this.input.select();
  }

  limpar(): void {
    this.input.value = "";
    this.refazer();
  }

  /** Pesquisa de novo o que está no campo. */
  refazer(): void {
    clearTimeout(this.espera);
    const meu = ++this.pedido;
    const { consulta } = this;
    if (!consulta) {
      this.el.hidden = true;
      this.acoes.ativa(false);
      return;
    }
    this.acoes
      .procurar(consulta)
      .then((p) => {
        if (meu === this.pedido) this.mostrar(p, consulta);
      })
      .catch((err) => this.acoes.falhou(err));
  }

  private mostrar(p: Pesquisa, consulta: string): void {
    const itens: HTMLElement[] = [
      ...this.acoes.pastas(consulta).map((x) => this.pasta(x)),
      ...p.achados.map((a) => this.achado(a, consulta)),
    ];
    const aviso = ressalva(p);
    if (itens.length === 0) {
      const nada = document.createElement("p");
      nada.className = "empty";
      nada.textContent = t("cadernos.nadaEncontrado");
      itens.push(nada);
    }
    if (aviso) {
      const el = document.createElement("p");
      el.className = "muted";
      el.textContent = aviso;
      itens.push(el);
    }
    this.el.replaceChildren(...itens);
    this.el.hidden = false;
    this.acoes.ativa(true);
  }

  private pasta(p: Pasta): HTMLElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "achado-pasta";
    const desenho = icone("pasta");
    desenho.classList.add("pasta-icone");
    el.append(desenho, this.acoes.caminho(p.id));
    el.addEventListener("click", () => this.acoes.abrirPasta(p.id));
    return el;
  }

  private achado(a: Achado, consulta: string): HTMLElement {
    const el = document.createElement("article");
    el.className = "achado-caderno";
    const botao = (classe: string, texto: string, fn: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = classe;
      b.textContent = texto;
      b.addEventListener("click", fn);
      return b;
    };
    const topo = botao("achado-nome", nomeDe(a.caderno), () =>
      a.lugares.length ? this.acoes.irPara(a.caderno, consulta, 0) : this.acoes.abrir(a.caderno),
    );
    const data = document.createElement("span");
    data.className = "muted";
    const partes = [this.acoes.caminho(this.acoes.pastaDe(a.caderno)), quando(a.caderno.alteradoEm)];
    if (a.noTitulo) partes.push(t("cadernos.noTitulo"));
    data.textContent = partes.filter(Boolean).join(" · ");
    topo.append(data);
    const linhas = linhasDe(a);
    el.append(
      topo,
      ...linhas
        .slice(0, LINHAS)
        .map(([i, linha]) => botao("achado-linha", linha, () => this.acoes.irPara(a.caderno, consulta, i))),
    );
    const resto = linhas.slice(LINHAS);
    if (resto.length)
      el.append(
        botao("achado-linha muted", t("cadernos.maisLugares", { n: resto.length }), () =>
          this.acoes.irPara(a.caderno, consulta, resto[0][0]),
        ),
      );
    return el;
  }
}
