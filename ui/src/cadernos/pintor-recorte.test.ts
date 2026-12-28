import { describe, expect, it } from "vitest";
import { recorteNaTela } from "./pintor";

describe("recorteNaTela", () => {
  it("retângulo dentro da tela fica inteiro", () => {
    expect(recorteNaTela(10, 10, 100, 100, 800, 600)).toEqual([0, 0, 1, 1]);
  });

  it("retângulo enorme é cortado na tela, com 8 px de folga, e a imagem acompanha", () => {
    // de -1000 a 9000 px: a tela (0 a 800) com folga é de -8 a 808
    const [u, v, w, h] = recorteNaTela(-1000, 0, 9000, 100, 800, 600);
    expect(u).toBeCloseTo(992 / 10000);
    expect(w).toBeCloseTo(816 / 10000);
    expect([v, h]).toEqual([0, 1]);
  });

  it("retângulo fora da tela fica vazio", () => {
    const [, , w] = recorteNaTela(2000, 0, 3000, 100, 800, 600);
    expect(w).toBe(0);
  });
});
