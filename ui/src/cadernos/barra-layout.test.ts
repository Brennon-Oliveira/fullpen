import { describe, expect, it } from "vitest";
import {
  alternarItem,
  aplicarOrdem,
  encaixar,
  layoutPadrao,
  lerLayout,
  limitar,
  posicionarPainel,
  reordenar,
} from "./barra-layout";

const AREA = { largura: 400, altura: 800 };

describe("lerLayout", () => {
  it("sem nada gravado, o padrão do aparelho", () => {
    expect(lerLayout(null, true).modo).toBe("baixo");
    expect(lerLayout(undefined, false).modo).toBe("cima");
    expect(lerLayout("lixo", true)).toEqual(layoutPadrao(true));
  });

  it("aceita o que foi gravado", () => {
    const l = lerLayout({ modo: "esquerda", x: 10, y: 20, ocultos: ["f:laco", "cores"] }, true);
    expect(l).toEqual({ modo: "esquerda", x: 10, y: 20, ocultos: ["f:laco", "cores"], ordem: [] });
  });

  it("modo que esta versão não conhece volta ao padrão, sem perder o resto", () => {
    const l = lerLayout({ modo: "diagonal", ocultos: ["cores"] }, true);
    expect(l.modo).toBe("baixo");
    expect(l.ocultos).toEqual(["cores"]);
  });

  it("descarta números inválidos, itens repetidos e itens que não existem", () => {
    const validos = new Set(["cores", "formas"]);
    const l = lerLayout(
      { modo: "cima", x: Number.NaN, y: "5", ocultos: ["cores", "cores", 3, "fantasma"] },
      true,
      validos,
    );
    expect(l.x).toBe(0);
    expect(l.y).toBe(0);
    expect(l.ocultos).toEqual(["cores"]);
  });
});

describe("encaixar", () => {
  it("perto de uma borda, encaixa nela", () => {
    expect(encaixar(10, 400, AREA)).toBe("esquerda");
    expect(encaixar(395, 400, AREA)).toBe("direita");
    expect(encaixar(200, 20, AREA)).toBe("cima");
    expect(encaixar(200, 790, AREA)).toBe("baixo");
  });

  it("no meio da folha, fica flutuante", () => {
    expect(encaixar(200, 400, AREA)).toBe("flutuante");
  });

  it("no canto vale a borda mais perto", () => {
    expect(encaixar(30, 10, AREA)).toBe("cima");
    expect(encaixar(10, 30, AREA)).toBe("esquerda");
  });

  it("a margem é o limite, inclusive", () => {
    expect(encaixar(56, 400, AREA)).toBe("esquerda");
    expect(encaixar(57, 400, AREA)).toBe("flutuante");
  });
});

describe("limitar", () => {
  it("mantém a barra dentro da área", () => {
    const barra = { largura: 300, altura: 50 };
    expect(limitar(-20, -5, barra, AREA)).toEqual({ x: 0, y: 0 });
    expect(limitar(300, 790, barra, AREA)).toEqual({ x: 100, y: 750 });
    expect(limitar(50, 60, barra, AREA)).toEqual({ x: 50, y: 60 });
  });

  it("barra maior que a área fica no canto", () => {
    expect(limitar(40, 40, { largura: 500, altura: 900 }, AREA)).toEqual({ x: 0, y: 0 });
  });
});

describe("alternarItem", () => {
  it("esconde e mostra sem repetir nem mexer na lista original", () => {
    const a = ["cores"];
    const b = alternarItem(a, "formas", false);
    expect(b).toEqual(["cores", "formas"]);
    expect(alternarItem(b, "formas", false)).toEqual(["cores", "formas"]);
    expect(alternarItem(b, "cores", true)).toEqual(["formas"]);
    expect(a).toEqual(["cores"]);
  });
});

describe("posicionarPainel", () => {
  const painel = { largura: 200, altura: 300 };
  const caixa = (esquerda: number, topo: number) => ({ esquerda, topo, largura: 40, altura: 40 });

  it("barra em cima: abre abaixo do botão, centrado", () => {
    expect(posicionarPainel(caixa(100, 20), painel, AREA, "cima")).toEqual({ x: 20, y: 70 });
  });

  it("barra embaixo: não cabe abaixo, abre acima do botão", () => {
    expect(posicionarPainel(caixa(100, 740), painel, AREA, "baixo")).toEqual({ x: 20, y: 430 });
  });

  it("não sai da área pelos lados", () => {
    expect(posicionarPainel(caixa(0, 20), painel, AREA, "cima").x).toBe(8);
    expect(posicionarPainel(caixa(380, 20), painel, AREA, "cima").x).toBe(192);
  });

  it("barra na esquerda: abre à direita do botão; na direita, à esquerda", () => {
    expect(posicionarPainel(caixa(8, 300), painel, AREA, "esquerda")).toEqual({ x: 58, y: 170 });
    expect(posicionarPainel(caixa(352, 300), painel, AREA, "direita")).toEqual({ x: 142, y: 170 });
  });

  it("em lateral, o painel não passa do topo nem do pé", () => {
    expect(posicionarPainel(caixa(8, 0), painel, AREA, "esquerda").y).toBe(8);
    expect(posicionarPainel(caixa(8, 780), painel, AREA, "esquerda").y).toBe(492);
  });
});

describe("reordenar", () => {
  it("move um item sem mexer na lista original", () => {
    const a = ["a", "b", "c", "d"];
    expect(reordenar(a, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reordenar(a, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(a).toEqual(["a", "b", "c", "d"]);
  });

  it("posição fora da lista ou igual não muda nada", () => {
    expect(reordenar(["a", "b"], 0, 5)).toEqual(["a", "b"]);
    expect(reordenar(["a", "b"], -1, 0)).toEqual(["a", "b"]);
    expect(reordenar(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("aplicarOrdem", () => {
  const fabrica = ["cursor", "tinteiro", "lapis", "borracha"] as const;

  it("sem ordem gravada, a de fábrica", () => {
    expect(aplicarOrdem(fabrica, [])).toEqual([...fabrica]);
  });

  it("usa a ordem escolhida, ignora o que não existe e repetidos", () => {
    expect(aplicarOrdem(fabrica, ["borracha", "fantasma", "cursor", "borracha"])).toEqual([
      "borracha",
      "cursor",
      "tinteiro",
      "lapis",
    ]);
  });

  it("ferramenta nova que a ordem não cita vai para o fim", () => {
    expect(aplicarOrdem(fabrica, ["lapis", "tinteiro"])).toEqual(["lapis", "tinteiro", "cursor", "borracha"]);
  });
});
