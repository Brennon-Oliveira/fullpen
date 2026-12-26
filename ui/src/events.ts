import type { EventCallback, UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Para todas as janelas: a escrita de um caderno acabou de ser lida. O dado é a id dele. */
export const ESCRITA_LIDA = "escrita-lida";
/** Para todas as janelas: o estado da sincronização com o Drive mudou. O dado é o `SyncStatus`. */
export const SYNC_ESTADO = "sync-estado";
/** Para todas as janelas: uma rodada mexeu em cadernos daqui; refaça a biblioteca. */
export const SYNC_MUDOU = "sync-mudou";
/** Para a janela que pediu: o destino da exportação foi escolhido e o trabalho começou. */
export const CADERNO_EXPORTANDO = "caderno-exportando";

/**
 * Ouve um evento endereçado a ESTA janela (`emit_to`/`emitTo`). O `listen` global do Tauri recebe
 * também os eventos endereçados a outras janelas: usá-lo para `tab-incoming`, `drag-over`, `pv-text`
 * etc. faz o evento chegar a todas as janelas abertas.
 */
export function listenHere<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<T>(event, handler);
}
