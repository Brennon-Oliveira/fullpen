// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Alvo, ligarEntrada } from "./entrada";

function montar(dedo = false) {
  const el = document.createElement("div");
  el.setPointerCapture = () => {};
  document.body.replaceChildren(el);
  const alvo = {
    paraMundo: (x: number, y: number) => ({ x, y }),
    pousar: vi.fn(),
    comecar: vi.fn(),
    continuar: vi.fn(),
    prever: vi.fn(),
    terminar: vi.fn(),
    cancelar: vi.fn(),
    arrastar: vi.fn(),
    rolar: vi.fn(),
    aproximar: vi.fn(),
    soltar: vi.fn(),
    parar: vi.fn(),
    dedoEscreve: () => dedo,
    pressao: (p: number) => p,
  } satisfies Alvo;
  ligarEntrada(el, alvo);
  const p = (tipo: string, pointerType: string, id: number, x: number, y: number, resto: PointerEventInit = {}) =>
    el.dispatchEvent(
      new PointerEvent(tipo, {
        pointerType,
        pointerId: id,
        clientX: x,
        clientY: y,
        buttons: 1,
        bubbles: true,
        ...resto,
      }),
    );
  return { el, alvo, p };
}

describe("entrada", () => {
  let agora = 10_000;
  beforeEach(() => {
    agora += 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => agora);
  });

  it("a caneta escreve com a pressão medida e termina ao subir", () => {
    const { alvo, p } = montar();
    p("pointerdown", "pen", 1, 10, 10, { pressure: 0.75 });
    p("pointermove", "pen", 1, 20, 10, { pressure: 0.6 });
    p("pointerup", "pen", 1, 20, 10, { buttons: 0 });
    expect(alvo.comecar).toHaveBeenCalledWith(expect.objectContaining({ x: 10, pressao: 0.75 }), false, false);
    expect(alvo.terminar).toHaveBeenCalledOnce();
  });

  it("a ponta de trás e o botão lateral apagam", () => {
    for (const buttons of [32, 2, 3]) {
      const { alvo, p } = montar();
      p("pointerdown", "pen", 1, 0, 0, { buttons, button: buttons === 32 ? 5 : 2 });
      expect(alvo.comecar).toHaveBeenCalledWith(expect.anything(), true, false);
    }
  });

  it("o sistema tomar o ponteiro não perde o traço", () => {
    const { alvo, p } = montar();
    p("pointerdown", "pen", 1, 0, 0);
    p("pointercancel", "pen", 1, 0, 0);
    expect(alvo.terminar).toHaveBeenCalledOnce();
    expect(alvo.cancelar).not.toHaveBeenCalled();
  });

  it("ignora a palma durante a escrita e logo depois; passado o prazo, o dedo move", () => {
    const { alvo, p } = montar();
    p("pointerdown", "pen", 1, 0, 0);
    p("pointerdown", "touch", 2, 50, 50);
    p("pointermove", "touch", 2, 90, 50);
    p("pointerup", "pen", 1, 0, 0);
    agora += 300;
    p("pointerdown", "touch", 3, 50, 50);
    p("pointermove", "touch", 3, 90, 50);
    expect(alvo.arrastar).not.toHaveBeenCalled();
    agora += 600;
    p("pointerdown", "touch", 4, 50, 50);
    p("pointermove", "touch", 4, 60, 53);
    expect(alvo.arrastar).toHaveBeenCalledWith(10, 3);
    expect(alvo.comecar).toHaveBeenCalledOnce();
  });

  it("a mão que encostou antes da ponta deixa de mover a folha", () => {
    const { alvo, p } = montar();
    p("pointerdown", "touch", 2, 50, 50);
    p("pointerdown", "pen", 1, 0, 0);
    p("pointermove", "touch", 2, 90, 50);
    expect(alvo.arrastar).not.toHaveBeenCalled();
  });

  it("dois dedos aproximam em torno do meio", () => {
    const { alvo, p } = montar();
    p("pointerdown", "touch", 1, 100, 100);
    p("pointerdown", "touch", 2, 200, 100);
    p("pointermove", "touch", 2, 300, 100);
    expect(alvo.aproximar).toHaveBeenCalledWith(2, 200, 100, false);
    expect(alvo.arrastar).toHaveBeenCalledWith(50, 0);
  });

  it("com o dedo escrevendo, o segundo dedo desfaz o risco e vira gesto", () => {
    const { alvo, p } = montar(true);
    p("pointerdown", "touch", 1, 100, 100);
    expect(alvo.comecar).toHaveBeenCalledOnce();
    p("pointerdown", "touch", 2, 200, 100);
    p("pointermove", "touch", 2, 300, 100);
    expect(alvo.cancelar).toHaveBeenCalledOnce();
    expect(alvo.aproximar).toHaveBeenCalled();
  });

  it("Ctrl + roda aproxima só a folha", () => {
    const { el, alvo } = montar();
    const janela = vi.fn();
    window.addEventListener("wheel", janela, true);
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true }));
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true }));
    window.removeEventListener("wheel", janela, true);
    expect(alvo.aproximar.mock.calls[0][0]).toBeGreaterThan(1);
    expect(alvo.rolar.mock.lastCall?.[1]).toBe(-40);
    expect(janela).not.toHaveBeenCalled();
  });
});
