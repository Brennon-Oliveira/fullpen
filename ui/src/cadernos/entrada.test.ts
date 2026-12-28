// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Alvo, ligarEntrada } from "./entrada";

function montar(dedo = false, trava = false) {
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
    soCaneta: () => trava,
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

  it("botão lateral apertado só com a caneta no ar ainda apaga o toque seguinte", () => {
    const { alvo, p } = montar();
    p("pointermove", "pen", 1, 0, 0, { buttons: 2 });
    p("pointerdown", "pen", 1, 0, 0, { buttons: 1, pressure: 0.5 });
    expect(alvo.comecar).toHaveBeenCalledWith(expect.anything(), true, false);
  });

  it("Samsung: no ar o botão chega como buttons 1 com pressão 0 e o toque seguinte apaga", () => {
    const { alvo, p } = montar();
    p("pointermove", "pen", 1, 0, 0, { buttons: 0, pressure: 0 });
    p("pointermove", "pen", 1, 1, 0, { buttons: 1, pressure: 0 });
    p("pointerdown", "pen", 1, 1, 0, { buttons: 1, pressure: 0.3 });
    expect(alvo.comecar).toHaveBeenCalledWith(expect.anything(), true, false);
  });

  it("Samsung: soltar o botão no ar volta a escrever", () => {
    const { alvo, p } = montar();
    p("pointermove", "pen", 1, 0, 0, { buttons: 1, pressure: 0 });
    p("pointermove", "pen", 1, 1, 0, { buttons: 0, pressure: 0 });
    p("pointerdown", "pen", 1, 1, 0, { buttons: 1, pressure: 0.3 });
    expect(alvo.comecar).toHaveBeenCalledWith(expect.anything(), false, false);
  });

  it("passado o instante, o toque sem botão volta a escrever", () => {
    const { alvo, p } = montar();
    p("pointermove", "pen", 1, 0, 0, { buttons: 2 });
    agora += 600;
    p("pointerdown", "pen", 1, 0, 0, { buttons: 1 });
    expect(alvo.comecar).toHaveBeenCalledWith(expect.anything(), false, false);
  });

  it("botão lateral apertado no meio do traço: o traço termina e passa a apagar", () => {
    const { alvo, p } = montar();
    p("pointerdown", "pen", 1, 0, 0, { buttons: 1 });
    p("pointermove", "pen", 1, 10, 0, { buttons: 3 });
    expect(alvo.terminar).toHaveBeenCalledOnce();
    expect(alvo.comecar).toHaveBeenLastCalledWith(expect.objectContaining({ x: 10 }), true, false);
    p("pointermove", "pen", 1, 20, 0, { buttons: 3 });
    expect(alvo.comecar).toHaveBeenCalledTimes(2);
  });

  it("Android: a caneta com o botão, que só chega pelo repasse nativo, apaga", () => {
    const { alvo } = montar();
    const nat = (a: number, x: number) =>
      window.dispatchEvent(new CustomEvent("fp-pen", { detail: { a, k: true, x, y: 5, p: 0.5 } }));
    nat(0, 10);
    nat(2, 20);
    nat(1, 20);
    expect(alvo.comecar).toHaveBeenCalledWith(expect.objectContaining({ x: 10 }), true, false);
    expect(alvo.continuar).toHaveBeenCalledOnce();
    expect(alvo.terminar).toHaveBeenCalledOnce();
  });

  it("Android: soltar o botão antes de levantar a caneta não deixa a borracha presa", () => {
    const { alvo, p } = montar();
    const nat = (a: number, k: boolean) =>
      window.dispatchEvent(new CustomEvent("fp-pen", { detail: { a, k, x: 5, y: 5, p: 0.5 } }));
    nat(0, true);
    nat(1, false); // o soltar chega já sem o botão
    expect(alvo.terminar).toHaveBeenCalledOnce();
    p("pointerdown", "pen", 1, 0, 0, { pressure: 0.5 });
    expect(alvo.comecar).toHaveBeenLastCalledWith(expect.anything(), false, false);
  });

  it("Android: um toque de verdade encerra um traço nativo que ficou sem o soltar", () => {
    const { alvo, p } = montar();
    window.dispatchEvent(new CustomEvent("fp-pen", { detail: { a: 0, k: true, x: 5, y: 5, p: 0.5 } }));
    p("pointerdown", "pen", 1, 0, 0, { pressure: 0.5 });
    expect(alvo.terminar).toHaveBeenCalledOnce();
    expect(alvo.comecar).toHaveBeenLastCalledWith(expect.anything(), false, false);
  });

  it("Android: o repasse é ignorado quando o ponteiro chegou, e sem botão não faz nada", () => {
    const { alvo, p } = montar();
    p("pointerdown", "pen", 1, 0, 0, { pressure: 0.5 });
    window.dispatchEvent(new CustomEvent("fp-pen", { detail: { a: 0, k: true, x: 1, y: 1, p: 0.5 } }));
    expect(alvo.comecar).toHaveBeenCalledOnce();
    p("pointerup", "pen", 1, 0, 0, { buttons: 0 });
    window.dispatchEvent(new CustomEvent("fp-pen", { detail: { a: 0, k: false, x: 1, y: 1, p: 0.5 } }));
    expect(alvo.comecar).toHaveBeenCalledOnce();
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

  it("com o cadeado, o dedo não escreve nem move a folha, mesmo com 'desenhar com o dedo'", () => {
    const { alvo, p } = montar(true, true);
    p("pointerdown", "touch", 1, 100, 100);
    p("pointermove", "touch", 1, 140, 100);
    p("pointerup", "touch", 1, 140, 100, { buttons: 0 });
    expect(alvo.comecar).not.toHaveBeenCalled();
    expect(alvo.arrastar).not.toHaveBeenCalled();
  });

  it("com o cadeado, dois dedos ainda aproximam e a caneta escreve", () => {
    const { alvo, p } = montar(false, true);
    p("pointerdown", "touch", 1, 100, 100);
    p("pointerdown", "touch", 2, 200, 100);
    agora += 200;
    p("pointermove", "touch", 2, 300, 100);
    expect(alvo.aproximar).toHaveBeenCalledWith(2, 200, 100, false);
    p("pointerup", "touch", 1, 100, 100, { buttons: 0 });
    p("pointerup", "touch", 2, 300, 100, { buttons: 0 });
    agora += 1000;
    p("pointerdown", "pen", 9, 5, 5, { pressure: 0.5 });
    expect(alvo.comecar).toHaveBeenCalledOnce();
  });

  it("com o cadeado, três ou mais contatos são a mão: nada move nem aproxima", () => {
    const { alvo, p } = montar(false, true);
    p("pointerdown", "touch", 1, 100, 100);
    p("pointerdown", "touch", 2, 200, 100);
    agora += 50;
    p("pointerdown", "touch", 3, 150, 160);
    agora += 300;
    p("pointermove", "touch", 2, 300, 100);
    p("pointermove", "touch", 3, 150, 200);
    expect(alvo.aproximar).not.toHaveBeenCalled();
    expect(alvo.arrastar).not.toHaveBeenCalled();
    // enquanto a mão não sai da tela, dois contatos que sobram também não valem
    p("pointerup", "touch", 3, 150, 200, { buttons: 0 });
    p("pointermove", "touch", 2, 320, 100);
    expect(alvo.aproximar).not.toHaveBeenCalled();
    p("pointerup", "touch", 1, 100, 100, { buttons: 0 });
    p("pointerup", "touch", 2, 320, 100, { buttons: 0 });
    expect(alvo.soltar).not.toHaveBeenCalled();
    // passada a mão, dois dedos valem de novo
    agora += 1000;
    p("pointerdown", "touch", 4, 100, 100);
    p("pointerdown", "touch", 5, 200, 100);
    agora += 200;
    p("pointermove", "touch", 5, 300, 100);
    expect(alvo.aproximar).toHaveBeenCalledOnce();
  });

  it("com o cadeado, dois contatos que chegam juntos esperam um instante antes de valer", () => {
    const { alvo, p } = montar(false, true);
    p("pointerdown", "touch", 1, 100, 100);
    p("pointerdown", "touch", 2, 200, 100);
    p("pointermove", "touch", 2, 300, 100); // sem tempo para um terceiro contato chegar
    expect(alvo.aproximar).not.toHaveBeenCalled();
    p("pointerdown", "touch", 3, 150, 160);
    agora += 300;
    p("pointermove", "touch", 2, 320, 100);
    expect(alvo.aproximar).not.toHaveBeenCalled();
  });

  it("com o cadeado, um contato largo é palma e é ignorado", () => {
    const { alvo, p } = montar(false, true);
    p("pointerdown", "touch", 1, 100, 100, { width: 80, height: 90 });
    p("pointerdown", "touch", 2, 200, 100);
    p("pointermove", "touch", 2, 300, 100);
    expect(alvo.aproximar).not.toHaveBeenCalled();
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
