// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { mountStatusBar } from "./statusbar";

function mount() {
  const root = document.createElement("footer");
  document.body.append(root);
  return { root, bar: mountStatusBar(root) };
}

describe("statusbar", () => {
  it("cria e atualiza segmentos pelo id", () => {
    const { root, bar } = mount();
    bar.set({ id: "a", text: "um" });
    bar.set({ id: "a", text: "dois", title: "dica" });
    const segs = root.querySelectorAll<HTMLElement>(".seg");
    expect(segs).toHaveLength(1);
    expect(segs[0]?.textContent).toBe("dois");
    expect(segs[0]?.title).toBe("dica");
  });

  it("segmento com onClick vira botão e o clique funciona", () => {
    const { root, bar } = mount();
    const onClick = vi.fn();
    bar.set({ id: "z", text: "100%", onClick });
    const el = root.querySelector<HTMLElement>(".seg");
    expect(el?.tagName).toBe("BUTTON");
    el?.click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("troca de texto para botão e volta sem duplicar", () => {
    const { root, bar } = mount();
    bar.set({ id: "a", text: "x" });
    bar.set({ id: "a", text: "x", onClick: () => {} });
    expect(root.querySelectorAll(".seg")).toHaveLength(1);
    expect(root.querySelector(".seg")?.tagName).toBe("BUTTON");
    bar.set({ id: "a", text: "x" });
    expect(root.querySelector(".seg")?.tagName).toBe("SPAN");
  });

  it("respeita o lado e remove", () => {
    const { root, bar } = mount();
    bar.set({ id: "a", text: "a" });
    bar.set({ id: "b", text: "b", align: "end" });
    const [start, end] = root.querySelectorAll(".status-group");
    expect(start?.textContent).toBe("a");
    expect(end?.textContent).toBe("b");
    bar.remove("a");
    expect(start?.textContent).toBe("");
    bar.clear();
    expect(end?.textContent).toBe("");
  });
});
