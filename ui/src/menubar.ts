import { getCommand, isEnabled, runCommand, shortcutOf } from "./commands";
import { closeMenu, type MenuItem, showMenu } from "./popup";

/**
 * Menus declarativos: a estrutura é dado (ids de comando, separadores, submenus) e cada item é
 * resolvido na hora de abrir, a partir do registro de comandos. Rótulo, atalho, "marcado" e
 * "desabilitado" vêm do comando, então mudam sozinhos com idioma, tema e estado.
 */
export type MenuSpec = "sep" | CommandSpec | SubmenuSpec;

/** Item que roda um comando. `label` é um rótulo próprio, para quando o do comando não serve neste menu. */
export interface CommandSpec {
  command: string;
  label?: () => string;
}

export interface SubmenuSpec {
  label: () => string;
  items: MenuSpec[];
}

export interface TopMenu {
  label: () => string;
  items: MenuSpec[];
}

/** Remove separadores no começo, no fim e em sequência. */
function compact(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const it of items) {
    if (it === "sep" && (out.length === 0 || out[out.length - 1] === "sep")) continue;
    out.push(it);
  }
  while (out[out.length - 1] === "sep") out.pop();
  return out;
}

/** Transforma a estrutura declarativa nos itens do `popup`. Comando que não existe fica de fora. */
export function resolveMenu(specs: MenuSpec[]): MenuItem[] {
  const items: MenuItem[] = [];
  for (const spec of specs) {
    if (spec === "sep") {
      items.push("sep");
    } else if ("items" in spec) {
      const submenu = resolveMenu(spec.items);
      if (submenu.length > 0) items.push({ label: spec.label(), submenu });
    } else {
      const c = getCommand(spec.command);
      if (!c) continue;
      const shortcut = shortcutOf(c.id);
      items.push({
        label: spec.label?.() ?? c.label(),
        shortcut: shortcut === "" ? undefined : shortcut,
        checked: c.checked?.(),
        disabled: !isEnabled(c.id),
        action: () => void runCommand(c.id),
      });
    }
  }
  return compact(items);
}

/** Todos os ids de comando citados nos menus (para o teste que confere se existem). */
export function referencedCommands(specs: MenuSpec[]): string[] {
  const ids: string[] = [];
  for (const spec of specs) {
    if (spec === "sep") continue;
    if ("items" in spec) ids.push(...referencedCommands(spec.items));
    else ids.push(spec.command);
  }
  return ids;
}

export function mountMenuBar(root: HTMLElement, menus: TopMenu[]) {
  let open: HTMLElement | null = null;
  const buttons = menus.map((m) => {
    const b = document.createElement("button");
    b.className = "menubtn";
    b.textContent = m.label();
    const openIt = () => {
      open?.classList.remove("open");
      open = b;
      b.classList.add("open");
      showMenu(b, resolveMenu(m.items), "below", () => {
        b.classList.remove("open");
        if (open === b) open = null;
      });
    };
    b.addEventListener("mousedown", (e) => {
      e.preventDefault(); // não rouba o foco de quem estava digitando
      if (open === b) closeMenu();
      else openIt();
    });
    b.addEventListener("mouseenter", () => {
      if (open && open !== b) openIt();
    });
    return b;
  });
  root.replaceChildren(...buttons);

  return {
    /** Reescreve os nomes dos menus (troca de idioma). Os itens já são lidos a cada abertura. */
    refresh() {
      menus.forEach((m, i) => {
        const text = m.label();
        const b = buttons[i];
        if (b && b.textContent !== text) b.textContent = text;
      });
    },
  };
}
