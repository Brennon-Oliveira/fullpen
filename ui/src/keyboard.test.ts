// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineCommand, resetCommands } from "./commands";
import { installKeyboard } from "./keyboard";

let off: () => void;

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

describe("installKeyboard", () => {
  beforeEach(() => {
    resetCommands();
    off = installKeyboard();
  });
  afterEach(() => {
    off();
    document.body.replaceChildren();
  });

  it("roda o comando do atalho e consome o evento", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "A", shortcut: "Mod+K", run });
    const e = press({ key: "k", code: "KeyK", ctrlKey: true });
    expect(run).toHaveBeenCalledOnce();
    expect(e.defaultPrevented).toBe(true);
  });

  it("ignora comando desabilitado e tenta o próximo com o mesmo atalho", () => {
    const off1 = vi.fn();
    const on = vi.fn();
    defineCommand({ id: "a", label: () => "A", shortcut: "Mod+K", when: () => false, run: off1 });
    defineCommand({ id: "b", label: () => "B", shortcut: "Mod+K", run: on });
    press({ key: "k", code: "KeyK", ctrlKey: true });
    expect(off1).not.toHaveBeenCalled();
    expect(on).toHaveBeenCalledOnce();
  });

  it("atalho sem modificador não dispara dentro de um campo de texto", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "A", shortcut: "F2", run });
    const input = document.createElement("input");
    document.body.append(input);
    press({ key: "F2", code: "F2" }, input);
    expect(run).not.toHaveBeenCalled();
    press({ key: "F2", code: "F2" });
    expect(run).toHaveBeenCalledOnce();
  });

  it("atalho com modificador dispara mesmo dentro de um campo", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "A", shortcut: "Mod+K", run });
    const input = document.createElement("input");
    document.body.append(input);
    press({ key: "k", code: "KeyK", ctrlKey: true }, input);
    expect(run).toHaveBeenCalledOnce();
  });

  it("bloqueia recarregar e imprimir do WebView, a menos que um comando use o atalho", () => {
    expect(press({ key: "F5", code: "F5" }).defaultPrevented).toBe(true);
    expect(press({ key: "p", code: "KeyP", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: "q", code: "KeyQ", ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it("desligar remove o ouvinte", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "A", shortcut: "Mod+K", run });
    off();
    press({ key: "k", code: "KeyK", ctrlKey: true });
    expect(run).not.toHaveBeenCalled();
  });
});
