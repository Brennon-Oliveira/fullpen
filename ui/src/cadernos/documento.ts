import type { TrocaDeFolha } from "./paginas";
import type { Traco } from "./traco";

/** Uma edição: os traços como estavam e como ficaram. Desfazer é trocar os dois lados. */
interface Edicao {
  antes: readonly Traco[];
  depois: readonly Traco[];
  /** A folha que saiu nesta edição. */
  folha?: TrocaDeFolha;
}

/** O que mudou: quem desenha e quem grava reagem a isto. */
export interface Mudanca {
  removidos: readonly number[];
  gravados: readonly Traco[];
  /** Uma folha saiu, ou voltou ao desfazer (`volta`). Os traços acima já estão no lugar novo. */
  folha?: TrocaDeFolha & { volta: boolean };
}

const HISTORICO_MAX = 500;

/** Os traços de um caderno aberto, com desfazer. Não conhece tela nem disco. */
export class Documento {
  readonly tracos = new Map<number, Traco>();
  private proxima = 1;
  private feitas: Edicao[] = [];
  private desfeitas: Edicao[] = [];
  private readonly ouvintes = new Set<(m: Mudanca) => void>();

  constructor(iniciais: readonly Traco[] = []) {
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

  editar(antes: readonly Traco[], depois: readonly Traco[], folha?: TrocaDeFolha): void {
    if (antes.length === 0 && depois.length === 0 && !folha) return;
    const e = { antes, depois, folha };
    this.feitas.push(e);
    if (this.feitas.length > HISTORICO_MAX) this.feitas.shift();
    this.desfeitas = [];
    this.trocar(e.antes, e.depois, folha && { ...folha, volta: false });
  }

  private trocar(sai: readonly Traco[], entra: readonly Traco[], folha?: Mudanca["folha"]): void {
    const ficam = new Set(entra.map((t) => t.id));
    const removidos = sai.filter((t) => !ficam.has(t.id)).map((t) => t.id);
    for (const id of removidos) this.tracos.delete(id);
    for (const t of entra) this.tracos.set(t.id, t);
    for (const fn of this.ouvintes) fn({ removidos, gravados: entra, folha });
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
    this.trocar(e.depois, e.antes, e.folha && { ...e.folha, volta: true });
  }

  refazer(): void {
    const e = this.desfeitas.pop();
    if (!e) return;
    this.feitas.push(e);
    this.trocar(e.antes, e.depois, e.folha && { ...e.folha, volta: false });
  }
}
