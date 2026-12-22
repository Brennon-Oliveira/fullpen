// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineCommand, resetCommands } from "./commands";
import { type MenuSpec, mountMenuBar, referencedCommands, resolveMenu } from "./menubar";
import { closeMenu } from "./popup";

describe("resolveMenu", () => {
  beforeEach(resetCommands);

  it("rótulo, atalho, marcado e desabilitado vêm do registro", () => {
    let on = true;
    defineCommand({
      id: "a",
      label: () => "Abrir",
      shortcut: "Mod+O",
      checked: () => on,
      when: () => on,
      run: () => {},
    });
    const [item] = resolveMenu([{ command: "a" }]);
    expect(item).toMatchObject({ label: "Abrir", shortcut: "Ctrl+O", checked: true, disabled: false });
    on = false;
    expect(resolveMenu([{ command: "a" }])[0]).toMatchObject({ checked: false, disabled: true });
  });

  it("rótulo próprio vence o do comando; sem atalho não inventa texto", () => {
    defineCommand({ id: "a", label: () => "Abrir", run: () => {} });
    expect(resolveMenu([{ command: "a", label: () => "Outro" }])[0]).toMatchObject({
      label: "Outro",
      shortcut: undefined,
    });
  });

  it("a ação roda o comando", () => {
    const run = vi.fn();
    defineCommand({ id: "a", label: () => "A", run });
    const item = resolveMenu([{ command: "a" }])[0];
    if (item === "sep" || !item?.action) throw new Error("item sem ação");
    item.action();
    expect(run).toHaveBeenCalledOnce();
  });

  it("comando inexistente some e os separadores sobrantes também", () => {
    defineCommand({ id: "a", label: () => "A", run: () => {} });
    defineCommand({ id: "b", label: () => "B", run: () => {} });
    const out = resolveMenu(["sep", { command: "a" }, "sep", { command: "x" }, "sep", { command: "b" }, "sep"]);
    expect(out.map((i) => (i === "sep" ? "-" : i.label))).toEqual(["A", "-", "B"]);
  });

  it("submenu vazio não aparece", () => {
    expect(resolveMenu([{ label: () => "Mais", items: [{ command: "x" }] }])).toEqual([]);
  });

  it("referencedCommands percorre submenus", () => {
    const specs: MenuSpec[] = [{ command: "a" }, "sep", { label: () => "S", items: [{ command: "b" }] }];
    expect(referencedCommands(specs)).toEqual(["a", "b"]);
  });
});

describe("mountMenuBar", () => {
  beforeEach(resetCommands);
  afterEach(() => {
    closeMenu();
    document.body.replaceChildren();
  });

  it("monta um botão por menu, abre ao pressionar e atualiza os nomes", () => {
    defineCommand({ id: "a", label: () => "Abrir", shortcut: "Mod+O", run: () => {} });
    let nome = "Arquivo";
    const root = document.createElement("div");
    document.body.append(root);
    const bar = mountMenuBar(root, [{ label: () => nome, items: [{ command: "a" }] }]);
    const button = root.querySelector<HTMLElement>(".menubtn");
    expect(button?.textContent).toBe("Arquivo");

    button?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(document.querySelector(".menu-key")?.textContent).toBe("Ctrl+O");
    expect(button?.classList.contains("open")).toBe(true);

    nome = "File";
    bar.refresh();
    expect(button?.textContent).toBe("File");
  });
});
