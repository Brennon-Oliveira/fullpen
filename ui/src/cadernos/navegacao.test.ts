import { describe, expect, it } from "vitest";
import { caixaDe, enquadrarFolha, folhaNoMeio, ladoAoSoltar, limitar, MARGEM, Roda, TOPO, vizinha } from "./navegacao";
import { dispor, linhasDaFolha } from "./paginas";

const A4 = { largura: 794, altura: 1123, branca: true };
const folhas = dispor([A4, A4, { largura: 500, altura: 400, branca: true }]);

describe("limites", () => {
  it("o que cabe fica no centro e o que não cabe para na borda", () => {
    const c = limitar({ x: 9000, y: -9000, escala: 1 }, [-397, 0, 397, 5000], 1000, 800);
    expect(c).toEqual({ x: -500, y: -TOPO, escala: 1 });
    expect(limitar({ ...c, y: 9000 }, [-397, 0, 397, 5000], 1000, 800).y).toBe(5000 + MARGEM - 800);
    expect(limitar({ ...c, y: 1234 }, [-397, 0, 397, 5000], 1000, 800).y).toBe(1234);
    // ampliada, a folha anda para os lados
    expect(limitar({ x: -300, y: 0, escala: 2 }, [-397, 0, 397, 5000], 1000, 800).x).toBe(-300);
  });

  it("a folha inteira cabe abaixo da barra", () => {
    const c = enquadrarFolha(folhas[1], 1400, 900);
    const y = (v: number) => (v - c.y) * c.escala;
    expect(y(folhas[1].y)).toBeCloseTo(TOPO);
    expect(y(folhas[1].y + 1123)).toBeCloseTo(900 - MARGEM);
    expect((0 - c.x) * c.escala).toBeCloseTo(700);
  });

  it("acha a folha do meio da tela", () => {
    const em = (y: number) => folhaNoMeio(folhas, { x: 0, y, escala: 1 }, 800);
    expect([em(-9000), em(0), em(900), em(2000), em(9e6)]).toEqual([0, 0, 1, 2, 2]);
  });
});

describe("vista lateral", () => {
  it("com a folha inteira na tela a vizinha fica toda de fora", () => {
    const [w, h] = [1400, 900];
    const c = enquadrarFolha(folhas[0], w, h);
    const d = vizinha(folhas, 0, 1, w / c.escala);
    const naTela = (folhas[1].x - (c.x + d.x)) * c.escala;
    expect(naTela).toBeGreaterThan(w);
    // alturas alinhadas pelo meio
    expect(folhas[1].y - (c.y + d.y)).toBeCloseTo(folhas[0].y - c.y);
  });

  it("ir e voltar deixa a câmera no lugar, mesmo entre tamanhos diferentes", () => {
    const [ida, volta] = [vizinha(folhas, 1, 2, 300), vizinha(folhas, 2, 1, 300)];
    expect([ida.x + volta.x, ida.y + volta.y]).toEqual([0, 0]);
  });

  it("soltar passa a folha com impulso ou com um quarto da tela", () => {
    expect([ladoAoSoltar(40, -1, 1000), ladoAoSoltar(300, 0, 1000), ladoAoSoltar(40, 0, 1000)]).toEqual([1, 1, 0]);
    expect([ladoAoSoltar(-40, 1, 1000), ladoAoSoltar(-300, 0, 1000), ladoAoSoltar(40, 1, 1000)]).toEqual([-1, -1, 0]);
    expect(ladoAoSoltar(0, -5, 1000)).toBe(0);
  });

  it("um gesto do touchpad vira uma folha só; cada clique da roda vira uma", () => {
    const r = new Roda();
    const gesto = Array.from({ length: 40 }, (_, i) => r.girar(12, 1000 + i * 16));
    expect(gesto.filter((v) => v !== 0)).toEqual([1]);
    expect(r.girar(100, 5000)).toBe(1);
    expect(r.girar(100, 5050)).toBe(1);
    expect(r.girar(-100, 5100)).toBe(-1);
  });
});

describe("linhas da folha", () => {
  it("a pauta tem as medidas da folha pautada do Samsung Notes", () => {
    const l = linhasDaFolha("pautado", { x: -800, y: 5000, largura: 1600, altura: 2262 });
    expect(l.y - 5000).toBeCloseTo(44.4);
    expect(l.passo).toBeCloseTo(72.2);
    // 31 linhas numa folha A4
    expect(Math.floor((2262 - 44.4) / l.passo) + 1).toBe(31);
  });

  it("grade e pontos começam em cada folha, centrados nela", () => {
    const [a, b] = [linhasDaFolha("pontilhado", folhas[0]), linhasDaFolha("pontilhado", folhas[1])];
    expect(b.y - folhas[1].y).toBe(a.y - folhas[0].y);
    expect(a.x).toBe(0);
    expect(caixaDe(folhas[0])).toEqual([-397, 0, 397, 1123]);
  });
});
