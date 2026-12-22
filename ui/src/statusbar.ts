/**
 * Barra de status por segmentos: cada parte da interface (zoom, posição, estado) publica o seu
 * pelo `id`, e a barra só sabe desenhá-los. Segmentos com `onClick` viram botão.
 */
export interface StatusSegment {
  id: string;
  text: string;
  title?: string;
  /** Lado da barra. Padrão: `start`. */
  align?: "start" | "end";
  onClick?: () => void;
}

export interface StatusBar {
  /** Cria o segmento ou, se o `id` existe, atualiza texto, dica, lado e clique. */
  set(seg: StatusSegment): void;
  remove(id: string): void;
  clear(): void;
}

export function mountStatusBar(root: HTMLElement): StatusBar {
  const start = document.createElement("div");
  start.className = "status-group";
  const end = document.createElement("div");
  end.className = "status-group";
  root.replaceChildren(start, end);
  const els = new Map<string, HTMLElement>();

  const make = (clickable: boolean): HTMLElement => {
    const el = document.createElement(clickable ? "button" : "span");
    el.className = "seg";
    return el;
  };

  return {
    set(seg) {
      let el = els.get(seg.id);
      const clickable = seg.onClick !== undefined;
      if (el && (el.tagName === "BUTTON") !== clickable) {
        el.remove();
        el = undefined;
      }
      if (!el) {
        el = make(clickable);
        els.set(seg.id, el);
      }
      el.dataset.id = seg.id;
      el.textContent = seg.text;
      el.title = seg.title ?? "";
      el.onclick = seg.onClick ? () => seg.onClick?.() : null;
      (seg.align === "end" ? end : start).append(el);
    },
    remove(id) {
      els.get(id)?.remove();
      els.delete(id);
    },
    clear() {
      for (const el of els.values()) el.remove();
      els.clear();
    },
  };
}
