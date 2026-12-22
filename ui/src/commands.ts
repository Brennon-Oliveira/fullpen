import { formatShortcut, normalizeShortcut, parseShortcut } from "./shortcut";

/**
 * Registro único de comandos. Menu, paleta e atalho de teclado saem desta lista: o rótulo do
 * atalho que o menu mostra é o mesmo que o teclado escuta (`shortcutOf`). Nada de atalho escrito
 * como texto solto num item de menu.
 */
export interface CommandDef {
  /** Estável e único, em minúsculas com ponto: `view.zoom-in`. */
  id: string;
  /** Função (não texto) para acompanhar a troca de idioma. */
  label: () => string;
  /** Texto de `shortcut.ts`: "Mod+Shift+P", "F5". */
  shortcut?: string;
  /** Falso: o comando não roda, o menu o desabilita e a paleta o esconde. */
  when?: () => boolean;
  /** Estado de "marcado" no menu (modo ligado, opção escolhida). */
  checked?: () => boolean;
  run: () => void | Promise<void>;
}

const registry = new Map<string, CommandDef>();

/** Registra o comando. Lança se o id já existe ou se o atalho está mal formado. */
export function defineCommand(def: CommandDef): CommandDef {
  if (registry.has(def.id)) throw new Error(`Comando duplicado: "${def.id}"`);
  if (def.shortcut) parseShortcut(def.shortcut);
  registry.set(def.id, def);
  return def;
}

export function commands(): CommandDef[] {
  return [...registry.values()];
}

export function getCommand(id: string): CommandDef | undefined {
  return registry.get(id);
}

export function isEnabled(id: string): boolean {
  const c = registry.get(id);
  return c !== undefined && (c.when?.() ?? true);
}

/** Atalho pronto para mostrar ("Ctrl+Shift+P"), ou "" se o comando não tem. É a única fonte do rótulo. */
export function shortcutOf(id: string): string {
  const s = registry.get(id)?.shortcut;
  return s ? formatShortcut(s) : "";
}

let onError: (id: string, err: unknown) => void = (id, err) => console.error(`Comando "${id}" falhou`, err);

/** Quem recebe a falha de um comando (o `boot` mostra um aviso). Padrão: `console.error`. */
export function setCommandErrorHandler(fn: (id: string, err: unknown) => void): void {
  onError = fn;
}

/** Roda o comando. `false` se não existe ou está desabilitado. Falha de `run` vai para o tratador, não sobe. */
export async function runCommand(id: string): Promise<boolean> {
  const c = registry.get(id);
  if (!c || !isEnabled(id)) return false;
  try {
    await c.run();
  } catch (err) {
    onError(id, err);
  }
  return true;
}

/** Grupos de ids que usam o mesmo atalho. Repetir só é válido com `when` que nunca são verdadeiros juntos. */
export function findShortcutConflicts(): string[][] {
  const byShortcut = new Map<string, string[]>();
  for (const c of registry.values()) {
    if (!c.shortcut) continue;
    const key = normalizeShortcut(c.shortcut);
    byShortcut.set(key, [...(byShortcut.get(key) ?? []), c.id]);
  }
  return [...byShortcut.values()].filter((ids) => ids.length > 1);
}

/** Esvazia o registro (testes). */
export function resetCommands(): void {
  registry.clear();
  onError = (id, err) => console.error(`Comando "${id}" falhou`, err);
}
