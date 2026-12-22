import { commands, isEnabled, runCommand } from "./commands";
import { matchesShortcut } from "./shortcut";

/** Atalhos do WebView que não fazem sentido num app desktop: recarregar a página e imprimir. */
const WEBVIEW_DEFAULTS = ["F5", "Mod+R", "Mod+Shift+R", "Mod+P"];

export interface KeyboardOptions {
  /** Bloqueia `WEBVIEW_DEFAULTS` quando nenhum comando os usa. Padrão: sim. */
  suppressWebviewDefaults?: boolean;
  /** Onde ouvir (padrão: `window`). Em teste, um elemento. */
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT";
}

/**
 * Liga o teclado ao registro de comandos: o primeiro comando habilitado cujo atalho casa roda e o
 * evento é consumido. Ouve na fase de captura, antes dos campos e do editor; por isso não registre
 * atalhos de edição nativos (Ctrl+C, Ctrl+V, Ctrl+Z...) e, ao reutilizar um atalho em contextos
 * diferentes, use `when` que nunca sejam verdadeiros juntos. Sem modificador (F2, Delete) o atalho
 * é ignorado enquanto o foco está num campo de texto. Devolve a função que desliga.
 */
export function installKeyboard(options: KeyboardOptions = {}): () => void {
  const target = options.target ?? window;
  const suppress = options.suppressWebviewDefaults ?? true;

  const onKeyDown = (ev: Event) => {
    const e = ev as KeyboardEvent;
    if (e.defaultPrevented || e.isComposing) return;
    const typing = isTypingTarget(e.target);
    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    for (const c of commands()) {
      if (!c.shortcut || !matchesShortcut(e, c.shortcut)) continue;
      if (typing && !hasModifier) continue;
      if (!isEnabled(c.id)) continue;
      e.preventDefault();
      void runCommand(c.id);
      return;
    }
    if (suppress && WEBVIEW_DEFAULTS.some((s) => matchesShortcut(e, s))) e.preventDefault();
  };

  target.addEventListener("keydown", onKeyDown, true);
  return () => target.removeEventListener("keydown", onKeyDown, true);
}
