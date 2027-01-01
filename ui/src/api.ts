import { call } from "./ipc-error";
import type { TabState } from "./tab-state";

/**
 * Ponte com o Rust: um método por comando, tipos escritos à mão (o contrato é este arquivo e o
 * `commands/` do crate app). Regras: nenhum `invoke` fora daqui; nome do comando em snake_case
 * igual ao da função Rust; argumentos em camelCase (o Tauri converte); retorno tipado; falha
 * sempre como `IpcError` (via `call`). Tipos de dados compartilhados ficam logo acima do objeto.
 */

/** O que uma janela recebe ao abrir. O Rust omite `active` quando não há item ativo. */
export interface WindowView {
  workspace: { items: TabState[]; active?: string | null };
  /** Grade de painéis (a interpretação é de `grid.ts`). */
  layout: unknown;
}

/** Janela aberta, para o menu "mover para...". `number` 1 é a principal. O nome visível é montado na interface. */
export interface WindowInfo {
  label: string;
  number: number;
  title: string;
}

/** Versão nova encontrada. `notes` é texto puro. */
export interface UpdateInfo {
  version: string;
  current: string;
  notes: string | null;
}

/** Estado da sincronização com o Google Drive (vem do Rust; `codigo` é `rede`, `login`, `cota`, `drive` ou `interno`). */
export type SyncStatus =
  | { estado: "indisponivel" }
  | { estado: "desligada" }
  | { estado: "sem_login" }
  | { estado: "ocioso"; ultima: number | null }
  | { estado: "sincronizando" }
  | { estado: "erro"; codigo: string };

export interface SyncMudou {
  subiu: number;
  baixou: number;
  conflitos: number;
  para_lixeira: number;
}

export interface Notes {
  version: string;
  markdown: string;
}

export type Papel = "liso" | "pautado" | "quadriculado" | "pontilhado";
/** Páginas, coluna sem fim para baixo ou tela sem fim para todos os lados. */
export type TipoCaderno = "folhas" | "rolagem" | "infinita";
/** `tema`: clara ou escura conforme o tema do app. */
export type CorPapel = "branca" | "escura" | "tema";

export interface Vista {
  x: number;
  y: number;
  escala: number;
}

export interface PaginaDoCaderno {
  largura: number;
  altura: number;
  /** Qual PDF do caderno e qual página dele. Ausente: a de mesmo número do primeiro. */
  fonte?: { arquivo: number; pagina: number };
  /** Folha sem PDF por baixo. */
  branca?: boolean;
  /** Ausente: o papel do caderno. */
  papel?: Papel;
}

/** O que havia no arquivo importado e não veio. */
export interface Fora {
  /** Imagens, caixas de texto e outros objetos que não são tinta. */
  objetos: number;
  tracos: number;
  folhas: number;
  pdfs: number;
  /** Folhas com um desenho de fundo que o Fullpen não tem. */
  modelos: number;
}

export interface Caderno {
  id: string;
  /** Vazio: sem título (quem mostra o texto é a interface). */
  titulo: string;
  criadoEm: number;
  alteradoEm: number;
  papel: Papel;
  tipo: TipoCaderno;
  cor: CorPapel;
  /** Uma folha por vez, passando para o lado. */
  lateral?: boolean;
  /** Só em caderno de folhas. */
  paginas?: PaginaDoCaderno[];
  vista?: Vista;
}

/** Pedaço de uma página de PDF, em unidades dela, e o tamanho da imagem. */
export interface Recorte {
  x: number;
  y: number;
  largura: number;
  altura: number;
  larguraPx: number;
  alturaPx: number;
}

/** Caixa de texto digitado, em unidades do mundo (`crates/core/src/textos.rs`). */
export interface Texto {
  /** Única no caderno, contando os traços. */
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly largura: number;
  readonly altura: number;
  readonly tamanho: number;
  /** 0xRRGGBB. */
  readonly cor: number;
  readonly negrito?: boolean;
  readonly texto: string;
}

/** Trecho escrito que casou com a pesquisa. */
export interface Lugar {
  /** A linha inteira, como foi lida. */
  linha: string;
  /** x0, y0, x1, y1 no mundo. */
  caixa: [number, number, number, number];
  /** Casou por semelhança: pode ser outra palavra. */
  parecido: boolean;
}

export interface Achado {
  caderno: Caderno;
  noTitulo: boolean;
  lugares: Lugar[];
}

export interface Pesquisa {
  achados: Achado[];
  /** Cadernos cuja escrita ainda está sendo lida: o resultado pode crescer. */
  faltam: number;
  /** Falso: este Windows não reconhece escrita, e só os títulos são pesquisados. */
  disponivel: boolean;
}

export interface Pasta {
  id: string;
  nome: string;
  /** A pasta que contém esta. Ausente: a raiz. */
  mae?: string;
}

/** A arrumação da biblioteca (`crates/core/src/pastas.rs`). */
export interface Pastas {
  itens: Pasta[];
  /** Caderno e a pasta dele. Quem não está aqui fica na raiz. */
  onde: Record<string, string>;
}

/** O que a exportação salvou. */
export interface Salvo {
  arquivo: string;
  paginas: number;
  /** Traços e textos fora das folhas, que não entraram. */
  fora: number;
}

/** Corpo binário: o Tauri manda os bytes como estão, sem JSON. */
const callBytes = (cmd: string, corpo: Uint8Array) => call<void>(cmd, corpo as unknown as Record<string, unknown>);

export const api = {
  /** Abre um endereço no navegador padrão (só esquemas permitidos pelo Rust). */
  openUrl: (url: string) => call<void>("open_url", { url }),
  /** Versão do app (a de `[workspace.package]`). */
  appVersion: () => call<string>("app_version"),
  /** Verdadeiro no build de desenvolvimento (ver `dev-mark.ts`). */
  isDevBuild: () => call<boolean>("is_dev_build"),

  loadWindow: () => call<WindowView>("load_window"),
  saveWindow: (tabs: TabState[], active: string | null, layout: unknown) =>
    call<void>("save_window", { tabs, active, layout }),
  closeItem: (id: string) => call<void>("close_item", { id }),
  listWindows: () => call<WindowInfo[]>("list_windows"),
  moveTab: (tab: TabState, to: string) => call<string>("move_tab", { tab, to }),
  newWindow: () => call<string>("new_window"),
  prewarm: () => call<void>("prewarm"),
  dragStart: (title: string, x: number, y: number, gx: number, gy: number, selfDrag: boolean) =>
    call<void>("drag_start", { title, x, y, gx, gy, selfDrag }),
  dragMove: (title: string, x: number, y: number) => call<void>("drag_move", { title, x, y }),
  dragCancel: () => call<void>("drag_cancel"),
  dropTab: (tab: TabState, x: number, y: number, gx: number, gy: number) =>
    call<string>("drop_tab", { tab, x, y, gx, gy }),
  dragAccept: (accept: boolean) => call<void>("drag_accept", { accept }),
  windowReady: () => call<void>("window_ready"),

  checkUpdate: () => call<UpdateInfo | null>("check_update"),
  downloadUpdate: () => call<void>("download_update"),
  installUpdate: () => call<void>("install_update"),
  startupReleaseNotes: () => call<Notes | null>("startup_release_notes"),
  openChangelog: () => call<Notes>("open_changelog"),

  syncEstado: () => call<SyncStatus>("sync_estado"),
  /** Abre o login do Google no navegador e espera a volta (até 3 minutos). */
  syncEntrar: () => call<SyncStatus>("sync_entrar"),
  syncSair: () => call<SyncStatus>("sync_sair"),
  syncAgora: () => call<void>("sync_agora"),

  cadernosListar: () => call<Caderno[]>("cadernos_listar"),
  cadernoCriar: (titulo: string, tipo: TipoCaderno, papel: Papel) =>
    call<Caderno>("caderno_criar", { titulo, tipo, papel }),
  cadernoLer: (id: string) => call<Caderno>("caderno_ler", { id }),
  cadernoRenomear: (id: string, titulo: string) => call<Caderno>("caderno_renomear", { id, titulo }),
  cadernoPapel: (id: string, papel: Papel) => call<void>("caderno_papel", { id, papel }),
  cadernoCor: (id: string, cor: CorPapel) => call<void>("caderno_cor", { id, cor }),
  cadernoLateral: (id: string, lateral: boolean) => call<void>("caderno_lateral", { id, lateral }),
  /** Acrescenta folhas em branco no fim, ou tira as que sobram dele. */
  cadernoFolhas: (id: string, paginas: readonly PaginaDoCaderno[]) => call<Caderno>("caderno_folhas", { id, paginas }),
  cadernoVista: (id: string, vista: Vista) => call<void>("caderno_vista", { id, vista }),
  /** Vai para a lixeira. */
  cadernoExcluir: (id: string) => call<void>("caderno_excluir", { id }),
  cadernoRestaurar: (id: string) => call<Caderno>("caderno_restaurar", { id }),
  /** PDF, nota do Samsung Notes (`.sdocx`) ou caderno do Fullpen (`.fullpen`). */
  cadernoImportar: (caminho: string) => call<{ caderno: Caderno; fora: Fora }>("caderno_importar", { caminho }),
  /** `filtro`: o nome do tipo na janela do sistema. */
  escolherArquivos: (filtro: string) => call<string[]>("escolher_arquivos", { filtro }),
  /** Traz à frente a outra janela que mostra o caderno. Falso se nenhuma mostra. */
  cadernoFocar: (id: string) => call<boolean>("caderno_focar", { id }),
  tintaLer: (id: string) => call<ArrayBuffer>("tinta_ler", { id }),
  /** `lote`: ver `codificarLote`. */
  tintaGravar: (lote: Uint8Array) => callBytes("tinta_gravar", lote),
  textosLer: (id: string) => call<Texto[]>("textos_ler", { id }),
  /** Troca todos os textos digitados do caderno. */
  textosGravar: (id: string, textos: readonly Texto[]) => call<void>("textos_gravar", { id, textos }),
  /** Vazio se ainda não há. */
  miniaturaLer: (id: string) => call<ArrayBuffer>("miniatura_ler", { id }),
  /** A id do caderno em 16 bytes e a imagem. */
  miniaturaGravar: (corpo: Uint8Array) => callBytes("miniatura_gravar", corpo),
  /** Nos títulos e na escrita de todos os cadernos, ou só na do caderno `id`. */
  escritaProcurar: (consulta: string, id: string | null = null) => call<Pesquisa>("escrita_procurar", { consulta, id }),
  /** O texto escrito nestes traços, que já devem estar no disco. Vazio se não há escrita neles. */
  escritaConverter: (id: string, tracos: number[]) => call<string>("escrita_converter", { id, tracos }),
  /**
   * Pergunta onde salvar e exporta o que está no disco. `folha`, a partir de 0: só ela. Nulo se a
   * pessoa desistiu. Escolhido o destino, a janela recebe `CADERNO_EXPORTANDO`.
   */
  cadernoExportar: (id: string, formato: "pdf" | "png", folha: number | null, nome: string, filtro: string) =>
    call<Salvo | null>("caderno_exportar", { id, formato, folha, nome, filtro }),

  pastasLer: () => call<Pastas>("pastas_ler"),
  pastaCriar: (nome: string, mae: string | null) => call<Pastas>("pasta_criar", { nome, mae }),
  pastaRenomear: (id: string, nome: string) => call<Pastas>("pasta_renomear", { id, nome }),
  /** O que havia nela passa para a de cima. */
  pastaExcluir: (id: string) => call<Pastas>("pasta_excluir", { id }),
  pastaMover: (id: string, mae: string | null) => call<Pastas>("pasta_mover", { id, mae }),
  /** Põe o caderno na pasta; nulo, na raiz. */
  cadernoGuardar: (id: string, pasta: string | null) => call<Pastas>("caderno_guardar", { id, pasta }),

  pdfBloco: (id: string, arquivo: number, pagina: number, recorte: Recorte) =>
    call<ArrayBuffer>("pdf_bloco", { id, arquivo, pagina, recorte }),
};
