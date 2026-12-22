/**
 * Forma mínima de uma aba que o módulo de janelas entende. Os campos do projeto (o conteúdo, o
 * cursor, o tipo) entram como propriedades extras: no Rust ficam em `Item::extra` e atravessam as
 * janelas sem serem interpretados.
 */
export interface TabState {
  id: string;
  /** Rótulo da janela dona. */
  window: string;
  title: string;
  /** Fixada: fica de fora do fechamento em lote e vai para a frente. */
  pinned?: boolean;
  /** Tem alterações ainda não gravadas. */
  dirty?: boolean;
  /** Arquivo ligado à aba, se houver. */
  path?: string | null;
  [campo: string]: unknown;
}
