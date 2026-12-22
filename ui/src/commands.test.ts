import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  commands,
  defineCommand,
  findShortcutConflicts,
  getCommand,
  isEnabled,
  resetCommands,
  runCommand,
  setCommandErrorHandler,
  shortcutOf,
} from "./commands";

const base = (id: string, extra: Partial<Parameters<typeof defineCommand>[0]> = {}) => ({
  id,
  label: () => id,
  run: () => {},
  ...extra,
});

describe("registro de comandos", () => {
  beforeEach(resetCommands);

  it("registra e lista na ordem de definição", () => {
    defineCommand(base("a.um"));
    defineCommand(base("a.dois"));
    expect(commands().map((c) => c.id)).toEqual(["a.um", "a.dois"]);
    expect(getCommand("a.um")?.label()).toBe("a.um");
  });

  it("recusa id duplicado e atalho inválido", () => {
    defineCommand(base("a.um"));
    expect(() => defineCommand(base("a.um"))).toThrow(/duplicado/);
    expect(() => defineCommand(base("a.dois", { shortcut: "Mod+" }))).toThrow(/inválido/);
  });

  it("shortcutOf devolve o texto para mostrar, vazio sem atalho", () => {
    defineCommand(base("a.um", { shortcut: "Mod+Shift+P" }));
    defineCommand(base("a.dois"));
    expect(shortcutOf("a.um")).toBe("Ctrl+Shift+P");
    expect(shortcutOf("a.dois")).toBe("");
    expect(shortcutOf("nao.existe")).toBe("");
  });

  it("when desabilita: isEnabled falso e runCommand não executa", async () => {
    const run = vi.fn();
    let on = false;
    defineCommand(base("a.um", { run, when: () => on }));
    expect(isEnabled("a.um")).toBe(false);
    expect(await runCommand("a.um")).toBe(false);
    expect(run).not.toHaveBeenCalled();
    on = true;
    expect(await runCommand("a.um")).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });

  it("id desconhecido não roda", async () => {
    expect(await runCommand("x")).toBe(false);
  });

  it("falha do comando vai para o tratador e não sobe", async () => {
    const handler = vi.fn();
    setCommandErrorHandler(handler);
    defineCommand(
      base("a.um", {
        run: async () => {
          throw new Error("boom");
        },
      }),
    );
    await expect(runCommand("a.um")).resolves.toBe(true);
    expect(handler).toHaveBeenCalledWith("a.um", expect.any(Error));
  });

  it("acha atalhos repetidos", () => {
    defineCommand(base("a.um", { shortcut: "Mod+K" }));
    defineCommand(base("a.dois", { shortcut: "ctrl+k" }));
    defineCommand(base("a.tres", { shortcut: "Mod+J" }));
    expect(findShortcutConflicts()).toEqual([["a.um", "a.dois"]]);
  });
});
