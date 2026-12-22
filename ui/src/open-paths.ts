import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { call } from "./ipc-error";

/** Evento enviado à janela principal quando chegam caminhos (o Rust só avisa; a fila é a fonte). */
export const OPEN_PATHS_EVENT = "open-paths";

/**
 * Retira a fila e entrega cada lote ao `handler`. Se chegar outro aviso enquanto o `handler` ainda
 * trabalha, a retirada é repetida ao fim (nada se perde, e dois lotes nunca rodam ao mesmo tempo).
 * Devolve quantos caminhos entregou.
 */
export function createDrain(
  take: () => Promise<string[]>,
  handler: (paths: string[]) => void | Promise<void>,
): () => Promise<number> {
  let running: Promise<number> | null = null;
  let again = false;
  const loop = async (): Promise<number> => {
    let total = 0;
    do {
      again = false;
      const paths = await take();
      if (paths.length > 0) {
        total += paths.length;
        await handler(paths);
      }
    } while (again);
    return total;
  };
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = loop().finally(() => (running = null));
    return running;
  };
}

/**
 * Liga a janela principal à fila de caminhos do sistema: retira o que já chegou (arquivos passados
 * ao iniciar o processo) e de novo a cada aviso. Chame uma vez, no boot da janela principal, depois
 * de os comandos de abrir arquivo estarem prontos. Devolve a função que desliga o ouvinte.
 */
export async function watchOpenPaths(handler: (paths: string[]) => void | Promise<void>): Promise<() => void> {
  const drain = createDrain(() => call<string[]>("take_open_paths"), handler);
  const unlisten = await getCurrentWebviewWindow().listen(OPEN_PATHS_EVENT, () => void drain());
  await drain();
  return unlisten;
}
