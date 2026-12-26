import { getCommand, isEnabled, runCommand, shortcutOf } from "./commands";
import { closeMenu, type MenuItem, showMenu } from "./popup";
import { menuDoBotao } from "./sincronizacao";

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

/** Botão fixo à direita da barra, fora dos menus (e por isso fora da paleta). */
export interface BotaoFim {
  texto: () => string;
  dica: () => string;
  /** Recebe o botão para ancorar um menu, se for o caso. */
  aoClicar: (botao: HTMLElement) => void;
}

export function mountMenuBar(root: HTMLElement, menus: TopMenu[], fim?: BotaoFim) {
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
  const botaoFim = document.createElement("button");
  botaoFim.className = "menubtn feedbackbtn";
  botaoFim.addEventListener("mousedown", (e) => e.preventDefault());
  botaoFim.addEventListener("click", () => fim?.aoClicar(botaoFim));
  const rotularFim = () => {
    if (!fim) return;
    botaoFim.textContent = fim.texto();
    botaoFim.title = fim.dica();
  };
  rotularFim();
  root.replaceChildren(...buttons, ...(fim ? [botaoFim] : []));

  // Aviso discreto de versão nova, antes do botão do fim: não interrompe o que a pessoa faz.
  const atualizar = document.createElement("button");
  atualizar.className = "menubtn updatebtn";
  atualizar.addEventListener("mousedown", (e) => e.preventDefault());

  // Estado da sincronização com o Drive, à esquerda do aviso de versão.
  const sincronia = document.createElement("button");
  sincronia.className = "menubtn syncbtn";
  sincronia.addEventListener("mousedown", (e) => e.preventDefault());

  return {
    /** Mostra o botão da sincronização (`null` o tira). */
    setSync(texto: string | null, dica: string, aoClicar: (botao: HTMLElement) => void) {
      if (!texto) return sincronia.remove();
      sincronia.textContent = texto;
      sincronia.title = dica;
      sincronia.onclick = () => aoClicar(sincronia);
      sincronia.oncontextmenu = (e) => {
        e.preventDefault();
        menuDoBotao(sincronia);
      };
      root.insertBefore(sincronia, atualizar.isConnected ? atualizar : fim ? botaoFim : null);
    },
    /** Mostra o botão de atualização (`null` o tira). */
    setUpdate(texto: string | null, dica: string, aoClicar: () => void) {
      if (!texto) return atualizar.remove();
      atualizar.textContent = texto;
      atualizar.title = dica;
      atualizar.onclick = aoClicar;
      root.insertBefore(atualizar, fim ? botaoFim : null);
      if (sincronia.isConnected) root.insertBefore(sincronia, atualizar);
    },
    /** Reescreve os nomes dos menus (troca de idioma). Os itens já são lidos a cada abertura. */
    refresh() {
      rotularFim();
      menus.forEach((m, i) => {
        const text = m.label();
        const b = buttons[i];
        if (b && b.textContent !== text) b.textContent = text;
      });
    },
  };
}
