// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineCommand, resetCommands } from "./commands";
import { openPalette } from "./palette";

const names = () => [...document.querySelectorAll(".modal-name")].map((n) => n.textContent);
const input = () => {
  const el = document.querySelector<HTMLInputElement>(".modal-search");
  if (!el) throw new Error("paleta fechada");
  return el;
};
const type = (text: string) => {
  const el = input();
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const key = (k: string) =>
  input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

describe("paleta", () => {
  beforeEach(resetCommands);
  afterEach(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.body.replaceChildren();
  });

  it("sem itens do app lista os comandos habilitados, com o atalho do registro", () => {
    defineCommand({ id: "a", label: () => "Abrir", shortcut: "Mod+O", run: () => {} });
    defineCommand({ id: "b", label: () => "Escondido", when: () => false, run: () => {} });
    openPalette();
    expect(names()).toEqual(["Abrir"]);
    expect(document.querySelector(".modal-badge")?.textContent).toBe("Ctrl+O");
  });

  it("filtra por busca aproximada e Enter roda o escolhido", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "Abrir arquivo", run: () => {} });
    defineCommand({ id: "b", label: () => "Aproximar zoom", run });
    openPalette();
    type("zoom");
    expect(names()).toEqual(["Aproximar zoom"]);
    key("Enter");
    expect(run).toHaveBeenCalledOnce();
    expect(document.querySelector(".palette-backdrop")).toBeNull();
  });

  it("setas movem a seleção", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "Um", run: () => {} });
    defineCommand({ id: "b", label: () => "Dois", run });
    openPalette();
    key("ArrowDown");
    key("Enter");
    expect(run).toHaveBeenCalledOnce();
  });

  it("com itens do app, o modo padrão é a lista deles e > troca para comandos", () => {
    const item = vi.fn();
    defineCommand({ id: "a", label: () => "Comando", run: () => {} });
    openPalette({ items: () => [{ name: "Recente", run: item }] });
    expect(names()).toEqual(["Recente"]);
    type(">");
    expect(names()).toEqual(["Comando"]);
  });

  it("modo linha usa o que o app fornece", () => {
    const gotoLine = vi.fn();
    openPalette({ lineCount: () => 10, gotoLine }, ":3");
    expect(names()).toEqual(["Ir para a linha 3"]);
    key("Enter");
    expect(gotoLine).toHaveBeenCalledWith(3, undefined);
  });

  it("mostra texto de vazio e aceita textos traduzidos", () => {
    openPalette({ texts: { nothingYet: "Vazio." } });
    expect(document.querySelector(".modal-empty")?.textContent).toBe("Vazio.");
  });

  it("Escape fecha e devolve o foco", () => {
    const refocus = vi.fn();
    openPalette({ refocus });
    key("Escape");
    expect(refocus).toHaveBeenCalledOnce();
    expect(document.querySelector(".palette-backdrop")).toBeNull();
  });
});
