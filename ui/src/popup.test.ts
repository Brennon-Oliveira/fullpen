// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeMenu, showMenu, showMenuAt } from "./popup";

function anchor(): HTMLElement {
  const a = document.createElement("button");
  document.body.append(a);
  return a;
}

const rows = () => [...document.querySelectorAll<HTMLElement>(".menu-item")];

describe("popup", () => {
  afterEach(() => {
    closeMenu();
    document.body.replaceChildren();
  });

  it("mostra rótulo, atalho e marca de cada item", () => {
    showMenu(anchor(), [{ label: "Abrir", shortcut: "Ctrl+O" }, "sep", { label: "Opção", checked: true }]);
    expect(rows().map((r) => r.textContent)).toEqual(["AbrirCtrl+O", "✓Opção"]);
    expect(document.querySelectorAll(".menu-sep")).toHaveLength(1);
  });

  it("clicar executa a ação e fecha o menu", () => {
    const action = vi.fn();
    const onClose = vi.fn();
    showMenu(anchor(), [{ label: "Fazer", action }], "below", onClose);
    rows()[0]?.click();
    expect(action).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.querySelector(".menu")).toBeNull();
  });

  it("item desabilitado não executa", () => {
    const action = vi.fn();
    showMenu(anchor(), [{ label: "Fazer", disabled: true, action }]);
    const row = rows()[0];
    expect(row?.classList.contains("disabled")).toBe(true);
    row?.click();
    expect(action).not.toHaveBeenCalled();
    expect(document.querySelector(".menu")).not.toBeNull();
  });

  it("Escape fecha", () => {
    showMenu(anchor(), [{ label: "A" }]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".menu")).toBeNull();
  });

  it("abre o submenu ao clicar e fecha tudo ao escolher", () => {
    const action = vi.fn();
    showMenu(anchor(), [{ label: "Mais", submenu: [{ label: "Dentro", action }] }]);
    rows()[0]?.click();
    expect(document.querySelectorAll(".menu")).toHaveLength(2);
    rows()[1]?.click();
    expect(action).toHaveBeenCalledOnce();
    expect(document.querySelector(".menu")).toBeNull();
  });

  it("abrir outro menu fecha o anterior", () => {
    showMenu(anchor(), [{ label: "A" }]);
    showMenu(anchor(), [{ label: "B" }]);
    expect(document.querySelectorAll(".menu")).toHaveLength(1);
  });

  it("menu de contexto remove a âncora ao fechar", () => {
    showMenuAt(10, 20, [{ label: "A" }]);
    expect(document.body.querySelectorAll("div[style]").length).toBeGreaterThan(0);
    closeMenu();
    expect(document.querySelector(".menu")).toBeNull();
    expect(document.body.children).toHaveLength(0);
  });
});
