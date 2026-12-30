// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ESPERA, ligarReordenacao, maisPerto } from "./reordenar-toque";

describe("maisPerto", () => {
  it("acha o centro mais próximo do ponto", () => {
    const c = [
      { x: 10, y: 10 },
      { x: 50, y: 10 },
      { x: 90, y: 10 },
    ];
    expect(maisPerto(c, 60, 12)).toBe(1);
    expect(maisPerto(c, 200, 0)).toBe(2);
    expect(maisPerto([], 0, 0)).toBe(-1);
  });
});

describe("ligarReordenacao", () => {
  let caixa: HTMLElement;
  let botoes: HTMLElement[];
  const aoSoltar = vi.fn();

  const evento = (tipo: string, x: number, y: number) => {
    const e = new Event(tipo, { bubbles: true, cancelable: true }) as PointerEvent;
    Object.assign(e, { clientX: x, clientY: y, pointerId: 1, pointerType: "touch", button: 0 });
    return e;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    aoSoltar.mockClear();
    caixa = document.createElement("div");
    botoes = ["a", "b", "c"].map((n, i) => {
      const b = document.createElement("button");
      b.textContent = n;
      b.getBoundingClientRect = () => ({ left: i * 40, top: 0, width: 40, height: 40 }) as DOMRect;
      b.setPointerCapture = () => {};
      caixa.append(b);
      return b;
    });
    document.body.append(caixa);
    ligarReordenacao({ container: caixa, itens: () => [...caixa.querySelectorAll("button")], aoSoltar });
  });
  afterEach(() => {
    vi.useRealTimers();
    caixa.remove();
  });

  it("toque curto continua sendo clique e não reordena", () => {
    const clique = vi.fn();
    botoes[0]?.addEventListener("click", clique);
    botoes[0]?.dispatchEvent(evento("pointerdown", 20, 20));
    vi.advanceTimersByTime(ESPERA - 100);
    botoes[0]?.dispatchEvent(evento("pointerup", 20, 20));
    botoes[0]?.click();
    expect(clique).toHaveBeenCalledTimes(1);
    expect(aoSoltar).not.toHaveBeenCalled();
  });

  it("segurar e arrastar troca o botão de lugar e avisa a posição nova", () => {
    const clique = vi.fn();
    botoes[0]?.addEventListener("click", clique);
    botoes[0]?.dispatchEvent(evento("pointerdown", 20, 20));
    vi.advanceTimersByTime(ESPERA + 10);
    expect(botoes[0]?.classList.contains("reordenando")).toBe(true);
    botoes[0]?.dispatchEvent(evento("pointermove", 100, 20));
    expect([...caixa.children].map((b) => b.textContent)).toEqual(["b", "c", "a"]);
    botoes[0]?.dispatchEvent(evento("pointerup", 100, 20));
    expect(aoSoltar).toHaveBeenCalledWith(0, 2);
    botoes[0]?.click();
    expect(clique).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    botoes[0]?.click();
    expect(clique).toHaveBeenCalledTimes(1);
  });

  it("mexer antes de a espera acabar desiste de segurar", () => {
    botoes[0]?.dispatchEvent(evento("pointerdown", 20, 20));
    botoes[0]?.dispatchEvent(evento("pointermove", 60, 20));
    vi.advanceTimersByTime(ESPERA + 10);
    expect(botoes[0]?.classList.contains("reordenando")).toBe(false);
  });

  it("soltar onde estava não avisa", () => {
    botoes[1]?.dispatchEvent(evento("pointerdown", 60, 20));
    vi.advanceTimersByTime(ESPERA + 10);
    botoes[1]?.dispatchEvent(evento("pointerup", 60, 20));
    expect(aoSoltar).not.toHaveBeenCalled();
  });

  it("o menu de contexto do toque longo não abre", () => {
    const menu = vi.fn();
    botoes[0]?.addEventListener("contextmenu", menu);
    botoes[0]?.dispatchEvent(evento("pointerdown", 20, 20));
    vi.advanceTimersByTime(ESPERA + 10);
    botoes[0]?.dispatchEvent(evento("contextmenu", 20, 20));
    expect(menu).not.toHaveBeenCalled();
  });
});
