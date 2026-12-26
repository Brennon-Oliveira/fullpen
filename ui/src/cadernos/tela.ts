import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type Caderno, type CorPapel, type Papel } from "../api";
import { abrirDialogo } from "../dialogo";
import { ESCRITA_LIDA, listenHere } from "../events";
import { gravarTudo, registrarGravacao } from "../gravacoes";
import { naMovel } from "../movel";
import { watchOpenPaths } from "../open-paths";
import { type MenuItem, showMenu } from "../popup";
import type { TabState } from "../tab-state";
import { errorMessage, t } from "../texto";
import { showToast } from "../toast";
import { BarraAbas } from "./abas";
import { Barra } from "./barra";
import { Biblioteca } from "./biblioteca";
import { mostrarTexto } from "./converter";
import { Editor } from "./editor";
import { instalarEncerramento } from "./encerrar";
import { exportar } from "./exportar";
import { importavel, nomeDoArquivo, oQueFicouDeFora } from "./importar";
import { Localizar } from "./localizar";
import { nomeDe } from "./nomes";
import { perguntarCaderno } from "./novo-caderno";
import { fecharOpcoes } from "./opcoes";
import { pedirNome } from "./pedir-nome";
import { abrirSessao, gravarMiniatura, type SessaoAberta } from "./sessao";

/** Aba de caderno. O Rust protege `caderno`: uma aba nunca troca de caderno. */
interface Aba extends TabState {
  caderno: string;
}

/**
 * No celular o app não recebe "fechar": o sistema o manda para o fundo e pode encerrá-lo sem aviso.
 * Por isso tudo é gravado quando a tela sai de vista.
 */
function gravarAoSair(): void {
  const gravar = () => void gravarTudo().catch(() => {});
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") gravar();
  });
  window.addEventListener("pagehide", gravar);
}

const erro = (err: unknown) => void showToast(errorMessage(err), "error");

/** A janela de cadernos: abas, biblioteca e folha. Uma por janela do app. */
export class Tela {
  readonly editor: Editor;
  readonly localizar: Localizar;
  private readonly barra: Barra;
  private readonly abasEl: BarraAbas;
  private readonly biblioteca: Biblioteca;
  private readonly folha = document.createElement("div");
  private readonly rotulo = getCurrentWindow().label;
  private abas: Aba[] = [];
  /** `null`: a biblioteca. */
  private ativa: string | null = null;
  private readonly sessoes = new Map<string, SessaoAberta>();
  private readonly abrindo = new Map<string, Promise<SessaoAberta>>();
  private entrada: number | null = null;
  private timerVista: ReturnType<typeof setTimeout> | undefined;
  private miniaturas: Promise<unknown> = Promise.resolve();

  constructor(private readonly raiz: HTMLElement) {
    this.editor = new Editor({
      mudou: () => {
        this.barra?.atualizar();
        this.agendarVista();
      },
      falhou: erro,
      folhas: () => void this.atual?.gravarFolhas().catch(erro),
    });
    this.barra = new Barra(this.editor);
    this.localizar = new Localizar({
      procurar: async (consulta) => {
        const id = this.atual?.caderno.id;
        return id ? api.escritaProcurar(consulta, id) : null;
      },
      realcar: (caixas, atual, ir) => this.editor.realcar(caixas, atual, ir),
      falhou: erro,
    });
    this.biblioteca = new Biblioteca({
      irPara: (c, consulta, lugar) =>
        void this.abrir(c)
          .then(() => {
            // aberto noutra janela, é ela que veio à frente
            if (this.atual?.caderno.id === c.id) this.localizar.abrir(consulta, lugar);
          })
          .catch(erro),
      falhou: erro,
      abrir: (c) => void this.abrir(c).catch(erro),
      novo: () => void this.novo().catch(erro),
      importar: () => void this.escolherArquivos().catch(erro),
      renomear: (c) => this.renomear(c),
      excluir: (c) => void this.excluir(c).catch(erro),
      exportar: (c) => void this.exportar("pdf", c).catch(erro),
    });
    this.abasEl = new BarraAbas({
      ativar: (id) => void this.ativar(id),
      fechar: (id) => void this.fechar(id).catch(erro),
      nova: () => void this.novo().catch(erro),
      renomear: (id) => this.renomearAba(id),
      arrasto: {
        onReorder: (ids) => {
          this.abas.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
          this.mostrar();
        },
        canTear: () => !naMovel(),
        onTearStart: (id, p) => {
          const a = this.aba(id);
          this.arrastada = a?.title ?? "";
          if (a) void api.dragStart(a.title, p.x, p.y, p.gx, p.gy, this.sozinha()).catch(erro);
        },
        onTearMove: (x, y) => {
          void api.dragMove(this.arrastada, x, y).catch(() => {});
        },
        onTearEnd: (id, p, cancelado) => void this.soltar(id, p, cancelado).catch(erro),
      },
    });
    this.folha.className = "area-folha";
    this.folha.append(this.editor.el, this.barra.el, this.barra.zoom, this.localizar.el);
    for (const ev of ["focusin", "focusout"]) this.folha.addEventListener(ev, () => this.barra.atualizar());
    // escrever tira o foco do campo da procura: Ctrl + Z e as teclas voltam a ser da folha
    this.editor.el.addEventListener(
      "pointerdown",
      (e) => {
        if (!(e.target as Element).closest(".digitando")) (document.activeElement as HTMLElement | null)?.blur();
      },
      true,
    );
    raiz.classList.add("cadernos");
    raiz.replaceChildren(this.abasEl.el, this.biblioteca.el, this.folha);
    registrarGravacao(() => this.guardarAtual());
  }

  personalizarBarra(): void {
    this.barra.personalizar();
  }

  /** Título da aba em arrasto: guardado ao começar, para a sombra e para o alvo. */
  private arrastada = "";

  async iniciar(): Promise<void> {
    await listenHere<Aba>("tab-incoming", ({ payload }) => void this.receber(payload));
    await listenHere<{ target: string; cx: number; cy: number; title: string }>("drag-over", ({ payload: p }) => {
      const dentro = this.abasEl.contem(p.cx, p.cy);
      if (dentro) this.entrada = this.abasEl.espaco(p.cx, p.title);
      else {
        this.entrada = null;
        this.abasEl.semEspaco();
      }
      void api.dragAccept(dentro).catch(() => {});
    });
    await listenHere("drag-leave", () => {
      this.abasEl.semEspaco();
      // o soltar chega logo depois como `tab-incoming`, que ainda usa a posição
      setTimeout(() => {
        this.entrada = null;
      }, 500);
    });
    await listenHere<string>("caderno-ativar", ({ payload }) => {
      const a = this.abas.find((x) => x.caderno === payload);
      if (a) void this.ativar(a.id);
    });
    await listenHere<string>(ESCRITA_LIDA, ({ payload }) => {
      if (this.ativa === null) this.biblioteca.pesquisa.refazer();
      else if (this.atual?.caderno.id === payload) this.localizar.refazer();
    });
    await getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type !== "leave") this.raiz.classList.toggle("soltar-arquivo", payload.type !== "drop");
      else this.raiz.classList.remove("soltar-arquivo");
      if (payload.type === "drop") void this.abrirArquivos(payload.paths);
    });
    if (naMovel()) gravarAoSair();
    else
      await instalarEncerramento(async () => {
        for (const a of [...this.abas]) await api.closeItem(a.id);
      });

    const { workspace } = await api.loadWindow();
    this.abas = workspace.items.filter((i): i is Aba => typeof i.caderno === "string");
    const inicial = workspace.active ?? this.abas[0]?.id ?? null;
    await this.ativar(this.aba(inicial) ? inicial : null);
    if (this.rotulo === "main") await watchOpenPaths((c) => this.abrirArquivos(c));
  }

  // ---- estado ----

  private aba(id: string | null): Aba | undefined {
    return this.abas.find((a) => a.id === id);
  }

  private get atual(): SessaoAberta | undefined {
    return this.ativa ? this.sessoes.get(this.ativa) : undefined;
  }

  get temAbas(): boolean {
    return this.abas.length > 0;
  }

  get aberto(): boolean {
    return this.atual !== undefined && !this.folha.hidden;
  }

  /** `null`: não há onde escolher papel (todas as páginas são de PDF). */
  get papel(): Papel | null {
    const c = this.atual?.caderno;
    return c && (c.tipo !== "folhas" || c.paginas?.some((p) => p.branca)) ? c.papel : null;
  }

  /** `null`: com PDF, o papel é sempre branco. */
  get corDoPapel(): CorPapel | null {
    const c = this.atual?.caderno;
    return c && (c.tipo !== "folhas" || c.paginas?.every((p) => p.branca)) ? c.cor : null;
  }

  get doc() {
    return this.atual?.doc;
  }

  /** Janela flutuante com uma aba só: arrastar a aba é arrastar a janela. */
  private sozinha(): boolean {
    return this.rotulo !== "main" && this.abas.length === 1;
  }

  private mostrar(): void {
    this.abasEl.mostrar(this.abas, this.ativa);
    void api.saveWindow(this.abas, this.ativa, null).catch(erro);
  }

  // ---- trocar de aba ----

  /** Uma rodada da sincronização trouxe ou tirou cadernos. */
  async aposSincronizar(): Promise<void> {
    if (this.ativa === null) await this.biblioteca.atualizar().catch(erro);
  }

  async ativar(id: string | null): Promise<void> {
    if (id !== null && id === this.ativa && this.aberto) return;
    this.deixarAtual();
    this.localizar.fechar();
    this.ativa = id;
    this.mostrar();
    const a = this.aba(id);
    this.biblioteca.el.hidden = a !== undefined;
    this.folha.hidden = a === undefined;
    if (!a) {
      await this.miniaturas;
      await this.biblioteca.atualizar().catch(erro);
      return;
    }
    try {
      const s = await this.sessao(a);
      if (this.ativa !== a.id) return; // trocou de aba enquanto lia
      this.editor.abrir(s);
      const nome = nomeDe(s.caderno);
      if (a.title !== nome) {
        a.title = nome;
        this.mostrar();
      }
    } catch (err) {
      erro(err);
      await this.tirar(a.id, true);
    }
  }

  private sessao(a: Aba): Promise<SessaoAberta> {
    const pronta = this.sessoes.get(a.id);
    if (pronta) return Promise.resolve(pronta);
    let p = this.abrindo.get(a.id);
    if (!p) {
      p = abrirSessao(a.caderno, () => showToast(t("cadernos.falhaGravar"), "error"))
        .then((s) => {
          this.sessoes.set(a.id, s);
          return s;
        })
        .finally(() => this.abrindo.delete(a.id));
      this.abrindo.set(a.id, p);
    }
    return p;
  }

  /** Tira o caderno da folha, guardando onde a pessoa estava e a miniatura. */
  private deixarAtual(): void {
    fecharOpcoes();
    this.editor.fecharTexto(); // o texto conta como conteúdo ao podar as folhas
    if (this.atual && this.aberto) this.editor.podarFolhas();
    void this.guardarAtual().catch(() => {});
    this.editor.guardar();
  }

  /** Grava vista e miniatura do caderno à vista. */
  private guardarAtual(): Promise<void> {
    const s = this.atual;
    this.editor.fecharTexto();
    clearTimeout(this.timerVista);
    if (!s || !this.aberto) return Promise.resolve();
    const vista = api.cadernoVista(s.caderno.id, { ...this.editor.vista });
    // o desenho é feito agora, antes de a folha receber outro caderno; só a compressão espera
    const imagem = s.miniaturaVelha ? this.editor.miniatura() : Promise.resolve(null);
    const mini = imagem.then(async (img) => {
      if (!img) return;
      s.miniaturaVelha = false;
      await gravarMiniatura(s.caderno.id, img);
    });
    // miniatura e vista são conforto: a falha delas não impede fechar
    this.miniaturas = Promise.allSettled([this.miniaturas, mini, vista]);
    return this.miniaturas.then(() => {});
  }

  private agendarVista(): void {
    clearTimeout(this.timerVista);
    this.timerVista = setTimeout(() => {
      const s = this.atual;
      if (s && this.aberto) void api.cadernoVista(s.caderno.id, { ...this.editor.vista }).catch(() => {});
    }, 1000);
  }

  // ---- abrir e criar ----

  async abrir(c: Caderno): Promise<void> {
    const ja = this.abas.find((a) => a.caderno === c.id);
    if (ja) return this.ativar(ja.id);
    if (await api.cadernoFocar(c.id)) return;
    const a: Aba = { id: crypto.randomUUID(), window: this.rotulo, title: nomeDe(c), caderno: c.id };
    this.abas.push(a);
    await this.ativar(a.id);
  }

  /** Pergunta o tipo e cria. Falso se a pessoa desistiu. */
  async novo(): Promise<boolean> {
    if (document.querySelector("dialog[open]")) return false;
    const pasta = this.pastaAVista;
    const e = await perguntarCaderno();
    if (!e) return false;
    const c = await api.cadernoCriar("", e.tipo, e.papel);
    await this.guardarNaPasta(c, pasta);
    await this.abrir(c);
    return true;
  }

  /** Com um caderno aberto não há pasta à vista: o novo vai para a raiz. */
  private get pastaAVista(): string | null {
    return this.ativa === null ? this.biblioteca.pasta : null;
  }

  private async guardarNaPasta(c: Caderno, pasta: string | null): Promise<void> {
    // sem conseguir, ele fica na raiz: não é motivo para não abrir
    if (pasta) await api.cadernoGuardar(c.id, pasta).catch(erro);
  }

  get naBiblioteca(): boolean {
    return this.ativa === null;
  }

  novaPasta(): void {
    this.biblioteca.novaPasta();
  }

  async novoEmOutraJanela(): Promise<void> {
    if (!(await this.novo())) return;
    const a = this.aba(this.ativa);
    if (a) await this.levar(a, "new");
  }

  async escolherArquivos(): Promise<void> {
    await this.abrirArquivos(await api.escolherArquivos(t("cadernos.tiposImportar")));
  }

  private async abrirArquivos(caminhos: string[]): Promise<void> {
    const aceitos = caminhos.filter(importavel);
    if (aceitos.length < caminhos.length) showToast(errorMessage({ code: "unsupported_file" }), "error");
    const pasta = this.pastaAVista;
    for (const caminho of aceitos) {
      // arquivo grande demora: o aviso só aparece se houver espera
      let fechar = () => {};
      const espera = setTimeout(() => {
        fechar = showToast(t("cadernos.importando", { nome: nomeDoArquivo(caminho) }), "info", 600_000);
      }, 400);
      try {
        const { caderno, fora } = await api.cadernoImportar(caminho);
        await this.guardarNaPasta(caderno, pasta);
        await this.abrir(caderno);
        const faltou = oQueFicouDeFora(fora);
        if (faltou) showToast(t("cadernos.importadoSem", { nome: nomeDe(caderno), faltou }), "info", 12_000);
      } catch (err) {
        erro(err);
      } finally {
        clearTimeout(espera);
        fechar();
      }
    }
  }

  // ---- escrita ----

  opcoesDaFerramenta(): void {
    this.barra.alternarOpcoes();
  }

  procurar(): void {
    if (this.aberto) this.localizar.abrir();
    else this.biblioteca.pesquisa.focar();
  }

  /** Lê o que está no laço e mostra o texto para conferir e copiar. */
  async converterSelecao(): Promise<void> {
    const s = this.atual;
    const ids = this.editor.idsDaSelecao;
    if (!s || ids.length === 0) return;
    let fechar = () => {};
    const espera = setTimeout(() => {
      fechar = showToast(t("cadernos.lendo"), "info", 600_000);
    }, 400);
    try {
      await s.gravar(); // o Rust lê os traços do disco
      const texto = await api.escritaConverter(s.caderno.id, ids);
      if (texto.trim()) mostrarTexto(texto);
      else showToast(t("cadernos.semEscrita"));
    } catch (err) {
      erro(err);
    } finally {
      clearTimeout(espera);
      fechar();
    }
  }

  /** Exclui a folha da vez. Vazia, sai na hora; com conteúdo, só depois de confirmar. */
  excluirFolha(): void {
    this.editor.fecharTexto();
    const { posicao } = this.editor;
    if (!posicao) return;
    if (this.editor.folhaVazia) {
      this.editor.excluirFolha();
      return;
    }
    const aviso = document.createElement("p");
    aviso.className = "muted";
    aviso.textContent = t("cadernos.excluirFolhaDica");
    let sim = false;
    const d = abrirDialogo(
      t("cadernos.excluirFolha", { n: posicao.folha }),
      [aviso],
      [
        { texto: t("cadernos.cancelar") },
        {
          texto: t("cadernos.excluir"),
          principal: true,
          aoClicar: () => {
            sim = true;
          },
        },
      ],
    );
    // só com o diálogo fechado: com ele aberto, a barra se atualizaria com as ferramentas desligadas
    d.el.addEventListener("close", () => sim && this.editor.excluirFolha());
  }

  // ---- fechar ----

  async fechar(id: string): Promise<void> {
    if (id === this.ativa) this.editor.fecharTexto();
    await this.sessoes.get(id)?.gravar();
    await this.tirar(id, true);
  }

  fecharAtual(): Promise<void> {
    return this.ativa ? this.fechar(this.ativa) : Promise.resolve();
  }

  /** `fechada`: sai da sessão do app; senão, foi para outra janela. */
  private async tirar(id: string, fechada: boolean): Promise<void> {
    const i = this.abas.findIndex((a) => a.id === id);
    if (i < 0) return;
    const eraAtiva = this.ativa === id;
    if (eraAtiva) this.deixarAtual();
    this.abas.splice(i, 1);
    this.sessoes.get(id)?.encerrar();
    this.sessoes.delete(id);
    if (fechada) await api.closeItem(id);
    if (this.rotulo !== "main" && this.abas.length === 0) {
      await this.miniaturas;
      await getCurrentWindow().destroy();
      return;
    }
    if (eraAtiva) {
      this.ativa = null;
      await this.ativar((this.abas[i] ?? this.abas[i - 1])?.id ?? null);
    } else this.mostrar();
  }

  proxima(): void {
    if (this.abas.length === 0) return;
    const i = this.abas.findIndex((a) => a.id === this.ativa);
    void this.ativar(this.abas[(i + 1) % this.abas.length].id);
  }

  // ---- entre janelas ----

  private async receber(item: Aba): Promise<void> {
    this.abasEl.semEspaco();
    if (this.aba(item.id)) return;
    this.abas.splice(this.entrada ?? this.abas.length, 0, { ...item, window: this.rotulo });
    this.entrada = null;
    await this.ativar(item.id);
    // a janela reserva só aparece agora, já com o caderno
    if (this.rotulo.startsWith("spare-")) await api.windowReady();
  }

  private async soltar(
    id: string,
    p: { x: number; y: number; cx: number; cy: number; gx: number; gy: number },
    cancelado: boolean,
  ): Promise<void> {
    const a = this.aba(id);
    if (!a || cancelado || (!this.sozinha() && this.abasEl.contem(p.cx, p.cy))) return api.dragCancel();
    await this.prepararSaida(id).catch(async (err: unknown) => {
      await api.dragCancel();
      throw err;
    });
    const destino = await api.dropTab(a, p.x, p.y, p.gx, p.gy);
    if (destino !== this.rotulo) await this.tirar(id, false);
  }

  /** A outra janela lê do disco: tudo precisa estar lá antes de a aba sair. */
  private async prepararSaida(id: string): Promise<void> {
    if (id === this.ativa) await this.guardarAtual();
    await this.sessoes.get(id)?.gravar();
  }

  /** `destino`: o rótulo de uma janela, ou `new`. */
  private async levar(a: Aba, destino: string): Promise<void> {
    await this.prepararSaida(a.id);
    if ((await api.moveTab(a, destino)) !== this.rotulo) await this.tirar(a.id, false);
  }

  async mover(ancora: HTMLElement): Promise<void> {
    const a = this.aba(this.ativa);
    if (!a) return;
    const para = (destino: string) => this.levar(a, destino);
    const itens: MenuItem[] = (await api.listWindows())
      .filter((w) => w.label !== this.rotulo)
      .map((w) => {
        const janela = w.number === 1 ? t("cadernos.janelaPrincipal") : t("cadernos.janela", { n: w.number });
        return {
          label: w.title ? t("cadernos.janelaCom", { janela, titulo: w.title }) : janela,
          action: () => void para(w.label).catch(erro),
        };
      });
    if (!this.sozinha()) {
      if (itens.length) itens.push("sep");
      itens.push({ label: t("cadernos.novaJanela"), action: () => void para("new").catch(erro) });
    }
    showMenu(ancora, itens);
  }

  moverAtual(): Promise<void> {
    return this.mover(this.abasEl.el);
  }

  // ---- caderno ----

  definirPapel(papel: Papel): void {
    const s = this.atual;
    if (!s) return;
    this.editor.definirPapel(papel);
    s.miniaturaVelha = true;
    void api.cadernoPapel(s.caderno.id, papel).catch(erro);
  }

  definirCorDoPapel(cor: CorPapel): void {
    const s = this.atual;
    if (!s) return;
    this.editor.definirCorDoPapel(cor);
    s.miniaturaVelha = true;
    void api.cadernoCor(s.caderno.id, cor).catch(erro);
  }

  alternarLateral(): void {
    const s = this.atual;
    if (!s) return;
    const lateral = !this.editor.lateral;
    this.editor.definirLateral(lateral);
    void api.cadernoLateral(s.caderno.id, lateral).catch(erro);
  }

  private renomearAba(id: string): void {
    const s = this.sessoes.get(id);
    if (s) this.renomear(s.caderno);
  }

  renomearAtual(): void {
    if (this.ativa) this.renomearAba(this.ativa);
  }

  private renomear(c: Caderno): void {
    const salvar = async (titulo: string) => {
      const novo = await api.cadernoRenomear(c.id, titulo);
      const a = this.abas.find((x) => x.caderno === c.id);
      if (a) {
        const s = this.sessoes.get(a.id);
        if (s) s.caderno = { ...s.caderno, titulo: novo.titulo };
        a.title = nomeDe(novo);
        this.mostrar();
      }
      if (this.ativa === null) await this.biblioteca.atualizar();
    };
    pedirNome(
      t("commands.cadernos.renomear").replace("…", ""),
      { valor: c.titulo, vazio: t("cadernos.semTitulo"), max: 200 },
      (titulo) => void salvar(titulo).catch(erro),
    );
  }

  /** `caderno`: da biblioteca, inteiro. Sem ele, o que está à vista; a imagem é só da folha da vez. */
  async exportar(formato: "pdf" | "png", caderno?: Caderno): Promise<void> {
    const c = caderno ?? this.atual?.caderno;
    if (!c) return;
    this.editor.fecharTexto();
    // o Rust lê do disco
    for (const s of this.sessoes.values()) if (s.caderno.id === c.id) await s.gravar();
    const { posicao } = this.editor;
    await exportar(c, formato, !caderno && formato === "png" && posicao ? posicao.folha - 1 : null);
  }

  private async excluir(c: Caderno): Promise<void> {
    const a = this.abas.find((x) => x.caderno === c.id);
    if (a) await this.fechar(a.id);
    else if (await api.cadernoFocar(c.id)) {
      showToast(t("cadernos.abertoEmOutra"), "error");
      return;
    }
    await api.cadernoExcluir(c.id);
    await this.biblioteca.atualizar();
    this.avisarExclusao(c);
  }

  private avisarExclusao(c: Caderno): void {
    showToast(t("cadernos.excluido", { nome: nomeDe(c) }), "info", 8000);
    const aviso = document.querySelector("#toasts > .toast:last-child");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn";
    b.textContent = t("cadernos.desfazer");
    b.addEventListener("click", () => {
      void api
        .cadernoRestaurar(c.id)
        .then(() => this.biblioteca.atualizar())
        .catch(erro);
    });
    aviso?.append(b);
  }
}

let tela: Tela | null = null;
/** A tela desta janela, depois do boot. */
export const telaAtual = () => tela;

export async function montarTela(raiz: HTMLElement): Promise<void> {
  tela = new Tela(raiz);
  await tela.iniciar();
}
