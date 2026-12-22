import { api, type Caderno } from "../api";
import { type MenuItem, showMenu } from "../popup";
import { t } from "../texto";
import { botaoIcone, icone } from "./icones";
import { nomeDe, quando } from "./nomes";
import { PesquisaNosCadernos } from "./pesquisa";

export interface AcoesBiblioteca {
  abrir(c: Caderno): void;
  novo(): void;
  importar(): void;
  renomear(c: Caderno): void;
  excluir(c: Caderno): void;
  /** Abre o caderno no resultado `lugar` da pesquisa. */
  irPara(c: Caderno, consulta: string, lugar: number): void;
  falhou(err: unknown): void;
}

/** A tela inicial: todos os cadernos, do mexido por último ao mais antigo. */
export class Biblioteca {
  readonly el = document.createElement("section");
  private readonly grade = document.createElement("div");
  readonly pesquisa: PesquisaNosCadernos;
  private urls: string[] = [];
  private pedido = 0;

  constructor(private readonly acoes: AcoesBiblioteca) {
    this.el.className = "biblioteca";
    const topo = document.createElement("header");
    const h = document.createElement("h1");
    h.textContent = t("cadernos.titulo");
    const botao = (classe: string, ic: "adicionar" | "importar", texto: string, fn: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = classe;
      b.append(icone(ic), texto);
      b.addEventListener("click", fn);
      return b;
    };
    this.pesquisa = new PesquisaNosCadernos({
      procurar: (consulta) => api.escritaProcurar(consulta),
      abrir: (c) => acoes.abrir(c),
      irPara: (c, consulta, lugar) => acoes.irPara(c, consulta, lugar),
      ativa: (sim) => {
        this.grade.hidden = sim;
      },
      falhou: (err) => acoes.falhou(err),
    });
    topo.append(
      h,
      this.pesquisa.campo,
      botao("btn", "importar", t("cadernos.importar"), () => acoes.importar()),
      botao("btn primary", "adicionar", t("cadernos.novo"), () => acoes.novo()),
    );
    this.grade.className = "cartoes";
    this.el.append(topo, this.pesquisa.el, this.grade);
  }

  async atualizar(): Promise<void> {
    this.pesquisa.refazer();
    const meu = ++this.pedido;
    const cadernos = await api.cadernosListar();
    if (meu !== this.pedido) return;
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
    if (cadernos.length === 0) {
      const v = document.createElement("div");
      v.className = "empty";
      const a = document.createElement("strong");
      a.textContent = t("cadernos.vazio");
      const b = document.createElement("p");
      b.textContent = t("cadernos.vazioDica");
      v.append(a, b);
      this.grade.replaceChildren(v);
      return;
    }
    // as miniaturas só são lidas ao entrar na tela
    const olho = new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        olho.unobserve(e.target);
        void this.miniatura(e.target as HTMLElement, meu);
      }
    });
    this.grade.replaceChildren(
      ...cadernos.map((c) => {
        const el = this.cartao(c);
        olho.observe(el);
        return el;
      }),
    );
  }

  private async miniatura(el: HTMLElement, pedido: number): Promise<void> {
    try {
      const dados = await api.miniaturaLer(el.dataset.id ?? "");
      if (dados.byteLength === 0 || pedido !== this.pedido) return;
      const url = URL.createObjectURL(new Blob([dados], { type: "image/webp" }));
      this.urls.push(url);
      const img = document.createElement("img");
      img.alt = "";
      img.src = url;
      el.querySelector(".cartao-folha")?.replaceChildren(img);
    } catch {
      /* sem miniatura o cartão mostra a folha em branco */
    }
  }

  private cartao(c: Caderno): HTMLElement {
    const nome = nomeDe(c);
    const el = document.createElement("article");
    el.className = "cartao";
    el.dataset.id = c.id;
    const abrir = document.createElement("button");
    abrir.type = "button";
    abrir.className = "cartao-abrir";
    const folha = document.createElement("span");
    folha.className = "cartao-folha";
    if (c.paginas?.some((p) => !p.branca)) folha.append(icone("pdf"));
    const titulo = document.createElement("span");
    titulo.className = "cartao-nome";
    titulo.textContent = nome;
    titulo.title = nome;
    const data = document.createElement("span");
    data.className = "muted";
    const n = c.paginas?.length ?? 0;
    const paginas = n === 0 ? "" : ` · ${n === 1 ? t("cadernos.umaPagina") : t("cadernos.paginas", { n })}`;
    data.textContent = quando(c.alteradoEm) + paginas;
    abrir.append(folha, titulo, data);
    abrir.addEventListener("click", () => this.acoes.abrir(c));
    const itens: MenuItem[] = [
      { label: t("cadernos.renomear"), action: () => this.acoes.renomear(c) },
      { label: t("cadernos.excluir"), action: () => this.acoes.excluir(c) },
    ];
    const mais = botaoIcone("mais", t("cadernos.opcoes", { nome }), (b) => showMenu(b, itens));
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showMenu(mais, itens);
    });
    el.append(abrir, mais);
    return el;
  }
}
