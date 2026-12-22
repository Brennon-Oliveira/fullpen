import type { Texto } from "../api";
import type { TrocaDeFolha } from "./paginas";
import type { Traco } from "./traco";

/** Os textos digitados antes e depois de uma edição. */
export interface TrocaDeTextos {
  antes: readonly Texto[];
  depois: readonly Texto[];
}

/** Uma edição: os traços como estavam e como ficaram. Desfazer é trocar os dois lados. */
interface Edicao {
  antes: readonly Traco[];
  depois: readonly Traco[];
  /** A folha que saiu nesta edição. */
  folha?: TrocaDeFolha;
  textos?: TrocaDeTextos;
}

/** O que mudou: quem desenha e quem grava reagem a isto. */
export interface Mudanca {
  removidos: readonly number[];
  gravados: readonly Traco[];
  /** Uma folha saiu, ou voltou ao desfazer (`volta`). Os traços acima já estão no lugar novo. */
  folha?: TrocaDeFolha & { volta: boolean };
  /** Algum texto digitado mudou. */
  textos?: boolean;
}

const HISTORICO_MAX = 500;

/** Os traços e os textos de um caderno aberto, com desfazer. Não conhece tela nem disco. */
export class Documento {
  readonly tracos = new Map<number, Traco>();
  readonly textos = new Map<number, Texto>();
  /** O texto que está sendo digitado, ainda fora do histórico. */
  private rascunho: Texto | null = null;
  private proxima = 1;
  private feitas: Edicao[] = [];
  private desfeitas: Edicao[] = [];
  private readonly ouvintes = new Set<(m: Mudanca) => void>();

  constructor(iniciais: readonly Traco[] = [], textos: readonly Texto[] = []) {
    for (const t of textos) {
      this.textos.set(t.id, t);
      this.proxima = Math.max(this.proxima, t.id + 1);
    }
    for (const t of iniciais) {
      this.tracos.set(t.id, t);
      this.proxima = Math.max(this.proxima, t.id + 1);
    }
  }

  aoMudar(fn: (m: Mudanca) => void): () => void {
    this.ouvintes.add(fn);
    return () => this.ouvintes.delete(fn);
  }

  novaId(): number {
    return this.proxima++;
  }

  /** Muda a cada pausa de quem digita: vai para o disco, mas só vira edição ao terminar. */
  rascunhar(t: Texto | null): void {
    if (t === this.rascunho) return;
    this.rascunho = t;
    for (const fn of this.ouvintes) fn({ removidos: [], gravados: [], textos: true });
  }

  textosParaGravar(): Texto[] {
    const r = this.rascunho;
    const todos = r ? new Map(this.textos).set(r.id, r) : this.textos;
    return [...todos.values()].filter((t) => t.texto.trim());
  }

  editar(antes: readonly Traco[], depois: readonly Traco[], folha?: TrocaDeFolha, textos?: TrocaDeTextos): void {
    const semTexto = !textos || textos.antes.length + textos.depois.length === 0;
    if (antes.length === 0 && depois.length === 0 && !folha && semTexto) return;
    const e: Edicao = { antes, depois, folha, textos: semTexto ? undefined : textos };
    this.feitas.push(e);
    if (this.feitas.length > HISTORICO_MAX) this.feitas.shift();
    this.desfeitas = [];
    this.trocar(e, false);
  }

  /** `volta`: desfazendo. */
  private trocar(e: Edicao, volta: boolean): void {
    const [sai, entra] = volta ? [e.depois, e.antes] : [e.antes, e.depois];
    if (e.textos) {
      const [saem, entram] = volta ? [e.textos.depois, e.textos.antes] : [e.textos.antes, e.textos.depois];
      const ficam = new Set(entram.map((t) => t.id));
      for (const t of saem) if (!ficam.has(t.id)) this.textos.delete(t.id);
      for (const t of entram) this.textos.set(t.id, t);
    }
    const ficam = new Set(entra.map((t) => t.id));
    const removidos = sai.filter((t) => !ficam.has(t.id)).map((t) => t.id);
    for (const id of removidos) this.tracos.delete(id);
    for (const t of entra) this.tracos.set(t.id, t);
    const folha = e.folha && { ...e.folha, volta };
    const textos = e.textos !== undefined;
    for (const fn of this.ouvintes) fn({ removidos, gravados: entra, folha, textos });
  }

  get podeDesfazer(): boolean {
    return this.feitas.length > 0;
  }

  get podeRefazer(): boolean {
    return this.desfeitas.length > 0;
  }

  desfazer(): void {
    const e = this.feitas.pop();
    if (!e) return;
    this.desfeitas.push(e);
    this.trocar(e, true);
  }

  refazer(): void {
    const e = this.desfeitas.pop();
    if (!e) return;
    this.feitas.push(e);
    this.trocar(e, false);
  }
}
