import { describe, expect, it } from "vitest";
import type { Texto } from "../api";
import { linhaDe, naArea, noPonto, somar } from "./selecao";
import { type Caneta, caixaDe, type Traco } from "./traco";

/** Uma reta de (x, y) a (x + l, y + a). */
function traco(id: number, x: number, y: number, l = 10, a = 20, caneta: Caneta = "esfera"): Traco {
  const pts = new Float32Array([0, 0, 1, 1, 0, l, a, 1, 1, 9]);
  return { id, caneta, cor: 0, largura: 2, ox: x, oy: y, pts, caixa: caixaDe(x, y, pts) };
}
const texto = (id: number, x: number, y: number): Texto => ({
  id,
  x,
  y,
  largura: 100,
  altura: 20,
  tamanho: 20,
  cor: 0,
  texto: "a",
});
const ids = (ts: { id: number }[] | undefined) => ts?.map((t) => t.id).sort((a, b) => a - b);

describe("o que está sob o cursor", () => {
  it("é o traço de cima, pelo caminho dele e não pela caixa", () => {
    const ts = [traco(1, 0, 0, 100, 100), traco(2, 0, 0, 100, 100), traco(3, 200, 0)];
    expect(ids(noPonto(ts, [], 50, 52, 4)?.tracos)).toEqual([2]);
    expect(noPonto(ts, [], 90, 10, 4)).toBeNull();
  });

  it("a tinta ganha do texto, e o texto ganha do marca-texto", () => {
    const marca = traco(9, 0, 0, 100, 0, "marca");
    expect(noPonto([marca], [texto(5, 0, -10)], 50, 0, 4)?.textos).toHaveLength(1);
    expect(ids(noPonto([marca, traco(2, 40, 0, 20, 0)], [texto(5, 0, -10)], 50, 0, 4)?.tracos)).toEqual([2]);
    expect(ids(noPonto([marca], [], 50, 0, 4)?.tracos)).toEqual([9]);
  });
});

it("somar junta sem repetir, e alternar tira o que já estava", () => {
  const [a, b] = [traco(1, 0, 0), traco(2, 0, 0)];
  const um = { tracos: [a], textos: [texto(5, 0, 0)] };
  const dois = { tracos: [a, b], textos: [] };
  expect(ids(somar(um, dois).tracos)).toEqual([1, 2]);
  expect(ids(somar(um, dois, true).tracos)).toEqual([2]);
  expect(somar(um, dois, true).textos).toHaveLength(1);
});

it("a área pega o traço que está quase todo dentro", () => {
  const area = [-5, -5, 30, -5, 30, 30, -5, 30];
  expect(ids(naArea([traco(1, 0, 0), traco(2, 28, 0, 90, 5)], [], area).tracos)).toEqual([1]);
});

describe("a linha escrita", () => {
  // duas linhas de seis letras, um pingo sobre a primeira e uma coluna longe
  const letras = [0, 1].flatMap((l) => [0, 1, 2, 3, 4, 5].map((i) => traco(l * 10 + i + 1, i * 22, l * 50)));
  const pingo = traco(30, 24, -4, 1, 1);
  const longe = traco(31, 400, 0);
  const todos = [...letras, pingo, longe];

  it("vai de ponta a ponta, sem passar para a de baixo nem para outra coluna", () => {
    expect(ids(linhaDe(todos, letras[3]))).toEqual([1, 2, 3, 4, 5, 6, 30]);
    expect(ids(linhaDe(todos, letras[6]))).toEqual([11, 12, 13, 14, 15, 16]);
    expect(ids(linhaDe(todos, pingo))).toEqual([1, 2, 3, 4, 5, 6, 30]);
  });

  it("um desenho grande vai sozinho", () => {
    expect(ids(linhaDe([...todos, traco(40, 0, 0, 300, 300)], traco(40, 0, 0, 300, 300)))).toEqual([40]);
  });
});
