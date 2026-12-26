import { api, type Caderno, type Pasta, type Pastas } from "../api";
import { naMovel } from "../movel";
import { type MenuItem, showMenu } from "../popup";
import { criarBotaoDaBiblioteca } from "../sincronizacao";
import { t } from "../texto";
import { AcoesPastas } from "./acoes-pastas";
import { botaoIcone, icone } from "./icones";
import { nomeDe, quando } from "./nomes";
import { cadernosDe, caminho, caminhoEmTexto, filhas, pastaDe, procurarPastas, SEM_PASTAS } from "./pastas";
import { PesquisaNosCadernos } from "./pesquisa";

export interface AcoesBiblioteca {
  abrir(c: Caderno): void;
  novo(): void;
  importar(): void;
  renomear(c: Caderno): void;
  excluir(c: Caderno): void;
  exportar(c: Caderno): void;
  /** Abre o caderno no resultado `lugar` da pesquisa. */
  irPara(c: Caderno, consulta: string, lugar: number): void;
  falhou(err: unknown): void;
}

/** A tela inicial: as pastas e os cadernos de uma pasta, do mexido por último ao mais antigo. */
export class Biblioteca {
  readonly el = document.createElement("section");
  private readonly titulo = document.createElement("h1");
  private readonly lista = document.createElement("div");
  private readonly grade = document.createElement("div");
  private readonly acoesPastas: AcoesPastas;
  private pastas: Pastas = SEM_PASTAS;
  private aberta: string | null = null;
  readonly pesquisa: PesquisaNosCadernos;
  private urls: string[] = [];
  private pedido = 0;

  constructor(private readonly acoes: AcoesBiblioteca) {
    this.el.className = "biblioteca";
    const topo = document.createElement("header");
    this.acoesPastas = new AcoesPastas((pedido) => {
      pedido.then(() => this.atualizar()).catch((err) => acoes.falhou(err));
    });
    const botao = (classe: string, ic: "adicionar" | "importar" | "pasta", texto: string, fn: () => void) => {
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
        this.lista.hidden = sim;
      },
      pastas: (consulta) => procurarPastas(this.pastas, consulta),
      caminho: (id) => caminhoEmTexto(this.pastas, id),
      pastaDe: (c) => pastaDe(this.pastas, c.id),
      abrirPasta: (id) => {
        this.pesquisa.limpar();
        this.irParaPasta(id);
      },
      falhou: (err) => acoes.falhou(err),
    });
    topo.append(
      this.titulo,
      this.pesquisa.campo,
      criarBotaoDaBiblioteca(),
      botao("btn", "pasta", t("cadernos.novaPasta"), () => this.novaPasta()),
      // importar PDF e notas abre o seletor de arquivos do computador: ainda não existe no celular
      ...(naMovel() ? [] : [botao("btn", "importar", t("cadernos.importar"), () => acoes.importar())]),
      botao("btn primary", "adicionar", t("cadernos.novo"), () => acoes.novo()),
    );
    this.lista.className = "pastas";
    this.grade.className = "cartoes";
    this.el.append(topo, this.pesquisa.el, this.lista, this.grade);
  }

  /** A pasta à vista: é nela que nasce um caderno. `null`: a raiz. */
  get pasta(): string | null {
    return this.aberta;
  }

  novaPasta(): void {
    this.acoesPastas.criar(this.aberta);
  }

  private irParaPasta(id: string | null): void {
    this.aberta = id;
    this.el.scrollTop = 0;
    this.atualizar().catch((err) => this.acoes.falhou(err));
  }

  /** O título é o caminho até a pasta aberta; cada parte leva de volta a ela. */
  private mostrarCaminho(): void {
    const partes: { id: string | null; nome: string }[] = [
      { id: null, nome: t("cadernos.titulo") },
      ...caminho(this.pastas, this.aberta),
    ];
    const nos = partes.map(({ id, nome }, i) => {
      const ultima = i === partes.length - 1;
      const el = document.createElement(ultima ? "span" : "button");
      el.textContent = nome;
      if (!ultima) {
        el.className = "caminho-parte";
        el.addEventListener("click", () => this.irParaPasta(id));
      }
      return el;
    });
    this.titulo.replaceChildren(...nos.flatMap((n, i) => (i ? [" › ", n] : [n])));
  }

  private mostrarPastas(cadernos: readonly Caderno[]): void {
    const cartoes = filhas(this.pastas, this.aberta).map((p) => this.cartaoDaPasta(p, cadernos));
    this.lista.replaceChildren(...cartoes);
  }

  private cartaoDaPasta(p: Pasta, cadernos: readonly Caderno[]): HTMLElement {
    const el = document.createElement("article");
    el.className = "pasta";
    const abrir = document.createElement("button");
    abrir.type = "button";
    abrir.className = "pasta-abrir";
    const nome = document.createElement("span");
    nome.className = "pasta-nome";
    nome.textContent = p.nome;
    nome.title = p.nome;
    const n = document.createElement("span");
    n.className = "pasta-conta";
    n.textContent = String(cadernosDe(this.pastas, cadernos, p.id).length + filhas(this.pastas, p.id).length);
    const desenho = icone("pasta");
    desenho.classList.add("pasta-icone");
    abrir.append(desenho, nome, n);
    abrir.addEventListener("click", () => this.irParaPasta(p.id));
    const menu = (b: HTMLElement) => showMenu(b, this.acoesPastas.menuDaPasta(this.pastas, p));
    const mais = botaoIcone("mais", t("cadernos.opcoes", { nome: p.nome }), menu);
    mais.classList.add("pasta-mais");
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      menu(mais);
    });
    el.append(abrir, mais);
    return el;
  }

  async atualizar(): Promise<void> {
    const meu = ++this.pedido;
    const [todos, pastas] = await Promise.all([
      api.cadernosListar(),
      // sem as pastas, os cadernos continuam à mão
      api.pastasLer().catch((err) => {
        this.acoes.falhou(err);
        return SEM_PASTAS;
      }),
    ]);
    if (meu !== this.pedido) return;
    this.pastas = pastas;
    // excluída por outra janela, volta à raiz
    if (!pastas.itens.some((p) => p.id === this.aberta)) this.aberta = null;
    this.pesquisa.refazer();
    this.mostrarCaminho();
    this.mostrarPastas(todos);
    const cadernos = cadernosDe(pastas, todos, this.aberta);
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
    if (cadernos.length === 0) {
      // com outras pastas à vista, a falta de caderno solto não precisa de aviso
      if (this.lista.childElementCount) {
        this.grade.replaceChildren();
        return;
      }
      const v = document.createElement("div");
      v.className = "empty";
      const a = document.createElement("strong");
      a.textContent = t(this.aberta ? "cadernos.pastaVazia" : "cadernos.vazio");
      const b = document.createElement("p");
      b.textContent = t(
        this.aberta ? "cadernos.pastaVaziaDica" : naMovel() ? "cadernos.vazioDicaMovel" : "cadernos.vazioDica",
      );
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
      this.acoesPastas.moverCaderno(this.pastas, c),
      { label: t("commands.cadernos.exportarPdf"), action: () => this.acoes.exportar(c) },
      "sep",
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
