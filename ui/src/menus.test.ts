// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ close: () => Promise.resolve() }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: () => Promise.resolve() }) }));

import { registerAtualizacaoCommands } from "./atualizacao";
import { registerCadernosCommands } from "./cadernos/comandos";
import { findShortcutConflicts, getCommand } from "./commands";
import { registerBaseCommands } from "./commands-base";
import { registerFeedbackCommands } from "./feedback";
import { type MenuSpec, referencedCommands, resolveMenu } from "./menubar";
import { topMenus } from "./menus";
import type { MenuItem } from "./popup";
import { registerSincronizacaoCommands } from "./sincronizacao";

const viewItems = (): MenuItem[] =>
  resolveMenu((topMenus.find((m) => m.label() === "Exibir")?.items ?? []) as MenuSpec[]);

describe("menus e comandos base", () => {
  beforeAll(() => {
    registerBaseCommands();
    registerAtualizacaoCommands();
    registerFeedbackCommands();
    registerSincronizacaoCommands();
    registerCadernosCommands(() => null);
  });

  it("todo comando citado nos menus existe no registro", () => {
    const ids = topMenus.flatMap((m) => referencedCommands(m.items));
    expect(ids.filter((id) => getCommand(id) === undefined)).toEqual([]);
  });

  it("nenhum atalho se repete entre os comandos", () => {
    expect(findShortcutConflicts()).toEqual([]);
  });

  it("o atalho que o menu mostra vem do registro", () => {
    const shortcuts = viewItems().map((i) => (i === "sep" ? "" : (i.shortcut ?? "")));
    expect(shortcuts).toContain("Ctrl+Shift+P");
    expect(shortcuts).toContain("Ctrl+0");
  });

  it("o submenu de tema marca exatamente a opção escolhida", () => {
    const sub = viewItems().find((i) => i !== "sep" && i.label === "Tema");
    const options = sub !== undefined && sub !== "sep" ? (sub.submenu ?? []) : [];
    const checked = options.filter((i) => i !== "sep" && i.checked === true);
    expect(options).toHaveLength(3);
    expect(checked).toHaveLength(1);
  });
});
