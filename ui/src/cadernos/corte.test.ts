import { describe, expect, it } from "vitest";
import { apagarTrecho, numerar } from "./corte";
import { caixaDe, POR_PONTO, type Traco } from "./traco";

function traco(pontos: readonly (readonly [number, number])[], raio = 1, ox = 0): Traco {
  const pts = new Float32Array(pontos.flatMap(([x, y], i) => [x, y, raio, 1, i * 10]));
  return { id: 7, caneta: "esfera", cor: 5, largura: 2, ox, oy: 0, pts, caixa: caixaDe(ox, 0, pts) };
}
const xs = (t: Traco) => [...t.pts].filter((_, i) => i % POR_PONTO === 0);
const reta = traco([
  [0, 0],
  [100, 0],
]);

describe("borracha que corta", () => {
  it("tira só o meio, com a ponta redonda encostando na borda da borracha", () => {
    const p = apagarTrecho(reta, 50, 0, 50, 0, 9) ?? [];
    expect(p).toHaveLength(2);
    // borracha de 41 a 59, traço com raio 1: a linha para em 40 e recomeça em 60
    expect(xs(p[0])[1]).toBeCloseTo(40, 3);
    expect(xs(p[1])[0]).toBeCloseTo(60, 3);
    expect(p[0].caixa[2]).toBeCloseTo(41, 3);
    expect(p[1].pts[4]).toBeCloseTo(6, 3); // o tempo do ponto acompanha
  });

  it("não encostou, devolve null; passou por tudo, não sobra nada", () => {
    expect(apagarTrecho(reta, 50, 11, 50, 11, 9)).toBeNull();
    expect(apagarTrecho(reta, -20, 0, 120, 0, 9)).toEqual([]);
    expect(apagarTrecho(traco([[0, 0]]), 5, 0, 5, 0, 9)).toEqual([]);
  });

  it("atravessando depressa, corta o caminho entre duas amostras", () => {
    const p = apagarTrecho(reta, 30, -400, 30, 400, 4) ?? [];
    expect(p.map((q) => xs(q).map(Math.round))).toEqual([
      [0, 25],
      [35, 100],
    ]);
  });

  it("apagar a ponta encurta, sem deixar migalha", () => {
    expect((apagarTrecho(reta, 100, 0, 100, 0, 9) ?? []).map((q) => xs(q).map(Math.round))).toEqual([[0, 90]]);
    expect(apagarTrecho(reta, 10.5, 0, 10.5, 0, 9)).toHaveLength(1);
  });

  it("numa curva com muitos pontos, nada do que sobra fica sob a borracha", () => {
    const circulo = traco(
      Array.from({ length: 200 }, (_, i) => [60 * Math.cos(i / 31.7), 60 * Math.sin(i / 31.7)] as const),
      1.5,
      1e8,
    );
    const p = apagarTrecho(circulo, 1e8 - 80, 10, 1e8 + 80, 14, 9) ?? [];
    expect(p).toHaveLength(3); // o começo do círculo também foi cortado
    for (const q of p)
      for (let i = 0; i < q.pts.length; i += POR_PONTO) {
        const [x, y] = [q.pts[i], q.pts[i + 1]];
        if (Math.abs(x) < 80) expect(Math.abs(y - (12 + x / 40))).toBeGreaterThan(10.4);
      }
  });

  it("cortar de novo um pedaço continua valendo, e o maior fica com a id", () => {
    const uma = apagarTrecho(reta, 30, 0, 30, 0, 4) ?? [];
    const duas = uma.flatMap((t) => apagarTrecho(t, 60, 0, 60, 0, 4) ?? [t]);
    let id = 100;
    expect(numerar(duas, () => id++).map((t) => t.id)).toEqual([100, 101, 7]);
  });
});
