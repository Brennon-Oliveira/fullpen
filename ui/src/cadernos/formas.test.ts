import { describe, expect, it } from "vitest";
import {
  ajustar,
  type Forma,
  formaDoArrasto,
  moldeDaForma,
  type P,
  reconhecer,
  retaSolta,
  tracoDaForma,
} from "./formas";
import { apagadosPor } from "./rabisco";
import { caixaDe, POR_PONTO, type Traco } from "./traco";

/** Ruído repetível: a mão treme em ondas, não em pontos soltos. */
function mao(semente: number, forca: number): (i: number) => P {
  const f = [1, 2, 3, 4].map((k) => Math.sin(semente * 12.9898 * k) * 43758.5453);
  const fr = (v: number) => (v - Math.floor(v)) * 2 * Math.PI;
  return (i) => [
    (forca * (Math.sin(i / 17 + fr(f[0])) + Math.sin(i / 7 + fr(f[1])))) / 2,
    (forca * (Math.sin(i / 19 + fr(f[2])) + Math.sin(i / 8 + fr(f[3])))) / 2,
  ];
}

/** Percorre os vértices à mão, com tremor e, se fechado, passando um pouco do começo. */
function desenhar(vs: readonly P[], semente: number, forca = 3): P[] {
  const m = mao(semente, forca);
  const out: P[] = [];
  for (let k = 1; k < vs.length; k++)
    for (let i = 0; i < 50; i++) {
      const u = i / 50;
      const [dx, dy] = m(out.length);
      out.push([vs[k - 1][0] + (vs[k][0] - vs[k - 1][0]) * u + dx, vs[k - 1][1] + (vs[k][1] - vs[k - 1][1]) * u + dy]);
    }
  return out;
}
const oval = (a: number, b: number, ang: number, s: number, voltas = 1.03): P[] => {
  const m = mao(s, 3);
  return Array.from({ length: 200 }, (_, i) => {
    const u = (i / 199) * 2 * Math.PI * voltas + s;
    const [x, y] = [a * Math.cos(u), b * Math.sin(u)];
    const [dx, dy] = m(i);
    return [x * Math.cos(ang) - y * Math.sin(ang) + dx, x * Math.sin(ang) + y * Math.cos(ang) + dy];
  });
};
const nome = (f: Forma | null) => (f?.tipo === "poligono" ? `poligono${f.cantos.length}` : (f?.tipo ?? null));
const SEMENTES = Array.from({ length: 25 }, (_, i) => i + 1);

function traco(id: number, ps: readonly P[], ox = 0, oy = 0): Traco {
  const pts = new Float32Array(ps.length * POR_PONTO);
  ps.forEach(([x, y], i) => {
    pts.set([x, y, 1, 1, i * 4], i * POR_PONTO);
  });
  return { id, caneta: "esfera", cor: 0, largura: 2, ox, oy, pts, caixa: caixaDe(ox, oy, pts) };
}

describe("formas", () => {
  it.each<[string, string, (s: number) => P[]]>([
    ["reta", "reta", (s) => desenhar([[0, 0], [200, 70]], s)], // biome-ignore format: tabela
    ["quadrado", "poligono4", (s) => desenhar([[0, 0], [120, 4], [118, 122], [-3, 118], [2, 3]], s)], // biome-ignore format: tabela
    ["quadrado começado no meio do lado", "poligono4", (s) => desenhar([[60, 0], [120, 0], [120, 120], [0, 120], [0, 0], [64, 2]], s)], // biome-ignore format: tabela
    ["retângulo comprido", "poligono4", (s) => desenhar([[0, 0], [260, 6], [258, 80], [2, 76], [0, 4]], s)], // biome-ignore format: tabela
    ["retângulo girado", "poligono4", (s) => desenhar([[0, 0], [150, 87], [100, 173], [-50, 87], [0, 0]], s)], // biome-ignore format: tabela
    ["triângulo", "poligono3", (s) => desenhar([[80, 0], [160, 140], [0, 136], [78, 2]], s)], // biome-ignore format: tabela
    ["losango", "poligono4", (s) => desenhar([[60, 0], [120, 90], [60, 180], [0, 90], [60, 0]], s)], // biome-ignore format: tabela
    ["círculo", "elipse", (s) => oval(70, 66, 0, s)],
    ["elipse", "elipse", (s) => oval(110, 55, 0.4, s)],
  ])("reconhece %s desenhado à mão", (_n, esperado, fazer) => {
    expect(SEMENTES.map((s) => nome(reconhecer(fazer(s), 24)))).toEqual(SEMENTES.map(() => esperado));
  });

  it("arruma: quadrado com lados iguais e no prumo, círculo redondo, reta quase horizontal nivelada", () => {
    const q = reconhecer(desenhar([[0, 0], [120, 6], [116, 124], [-4, 118], [2, 3]], 3), 24); // biome-ignore format: tabela
    if (q?.tipo !== "poligono") throw new Error("não é polígono");
    const [a, b, c] = q.cantos;
    expect(a[1]).toBeCloseTo(b[1], 6);
    expect(b[0]).toBeCloseTo(c[0], 6);
    expect(b[0] - a[0]).toBeCloseTo(c[1] - b[1], 6);
    const o = reconhecer(oval(70, 64, 0, 2), 24);
    expect(o?.tipo === "elipse" && o.a === o.b).toBe(true);
    const r = reconhecer(desenhar([[0, 0], [200, 8]], 1, 1), 24); // biome-ignore format: tabela
    expect(r?.tipo === "reta" && r.de[1] === r.ate[1]).toBe(true);
  });

  it("deixa em paz o que não é forma: letra, onda, espiral, toque", () => {
    const m = Array.from({ length: 200 }, (_, i): P => [i * 0.8, 40 * Math.abs(Math.sin(i / 20))]);
    const onda = Array.from({ length: 200 }, (_, i): P => [i * 1.5, 30 * Math.sin(i / 15)]);
    const espiral = Array.from({ length: 300 }, (_, i): P => [(i / 3) * Math.cos(i / 15), (i / 3) * Math.sin(i / 15)]);
    const oito = Array.from({ length: 200 }, (_, i): P => [40 * Math.sin(i / 16), 70 * Math.sin(i / 32)]);
    const toque: P[] = [[0, 0], [1, 1], [2, 0]]; // biome-ignore format: tabela
    for (const d of [m, onda, espiral, oito, toque]) expect(reconhecer(d, 24)).toBeNull();
  });

  it("sem segurar, só endireita o traço comprido e bem reto", () => {
    const linha = (l: number, curva: number) =>
      Array.from({ length: 60 }, (_, i): P => [(l * i) / 59, 3 + curva * Math.sin((Math.PI * i) / 59)]);
    expect(retaSolta(linha(200, 3), 120)).toEqual({ tipo: "reta", de: [0, 3], ate: [200, 3] });
    expect(retaSolta(linha(60, 0), 120)).toBeNull(); // traço de letra
    expect(retaSolta(linha(200, 12), 120)).toBeNull(); // arco de propósito
  });

  it("sem subir a caneta, a reta gira pela ponta e o círculo cresce", () => {
    const r: Forma = { tipo: "reta", de: [0, 0], ate: [100, 0] };
    expect(ajustar(r, [100, 2], [150, 82])).toMatchObject({ de: [0, 0], ate: [150, 80] });
    const e: Forma = { tipo: "elipse", cx: 0, cy: 0, a: 50, b: 50, ang: 0 };
    expect(ajustar(e, [50, 0], [100, 0])).toMatchObject({ a: 100, b: 100 });
  });

  it("o traço da forma fecha, tem espessura única e mantém a identidade", () => {
    const t = traco(7, oval(70, 70, 0, 1), 1e7, 5);
    const f = tracoDaForma({ tipo: "elipse", cx: 0, cy: 0, a: 70, b: 70, ang: 0 }, t, 0.05);
    const n = f.pts.length;
    expect([f.id, f.ox, f.cor]).toEqual([7, 1e7, 0]);
    expect([f.pts[0], f.pts[1]]).toEqual([f.pts[n - POR_PONTO], f.pts[n - POR_PONTO + 1]]);
    expect(new Set(f.pts.filter((_, i) => i % POR_PONTO === 2)).size).toBe(1);
  });
});

describe("rabisco", () => {
  const letra = (id: number, x: number) => traco(id, Array.from({ length: 30 }, (_, i): P => [6 * Math.sin(i / 4), i]), x, 0); // biome-ignore format: linha
  const palavra = [0, 20, 40, 60].map((x, i) => letra(i + 1, x));
  const deitado = Array.from({ length: 240 }, (_, i): P => [30 + 45 * Math.sin(i / 9), 2 + i * 0.11]);
  const zigue = Array.from({ length: 240 }, (_, i): P => [-8 + i * 0.33, 15 + 20 * Math.sin(i / 7)]);

  it.each([
    ["deitado", deitado],
    ["em zigue-zague", zigue],
  ])("%s apaga a palavra inteira, longe da origem inclusive", (_n, ps) => {
    const longe = palavra.map((t) => ({ ...t, ox: t.ox + 1e8, caixa: caixaDe(t.ox + 1e8, t.oy, t.pts) }));
    expect(apagadosPor(traco(9, ps, 1e8, 0), longe, 12).map((t) => t.id)).toEqual([1, 2, 3, 4]);
  });

  it("poupa o vizinho e a linha comprida que só passa por baixo", () => {
    const linha = traco(20, [[-500, 15], [600, 15]]); // biome-ignore format: linha
    const ids = apagadosPor(traco(9, deitado), [...palavra, letra(30, 140), linha], 12).map((t) => t.id);
    expect(ids).toEqual([1, 2, 3, 4]);
  });

  it("escrever por cima do marca-texto ou de uma linha não apaga nada", () => {
    const baixo = Array.from({ length: 150 }, (_, i): P => [i * 4, 8 * Math.sin(i / 8)]);
    const marca = { ...traco(1, baixo), caneta: "marca" as const };
    const linha = traco(2, baixo);
    const onda = traco(
      9,
      Array.from({ length: 150 }, (_, i): P => [i * 4, 30 * Math.sin(i / 8)]),
    );
    const mmm = traco(
      9,
      Array.from({ length: 300 }, (_, i): P => [20 + i * 1.8, 20 * Math.sin(i / 5)]),
    );
    for (const r of [onda, mmm]) expect(apagadosPor(r, [marca, linha], 12)).toEqual([]);
    expect(apagadosPor(traco(9, zigue), [{ ...traco(3, [[0, 15], [70, 15]]), caneta: "marca" }], 12)).toEqual([]); // biome-ignore format: linha
  });

  it("escrita comum não apaga: riscar uma vez, cortar o t, escrever mmm no branco ou perto", () => {
    const risco = traco(
      9,
      Array.from({ length: 40 }, (_, i): P => [i * 2 - 5, 15]),
    );
    const sublinhado = traco(
      9,
      Array.from({ length: 60 }, (_, i): P => [35 + 45 * Math.sin(i / 12), 40 + i * 0.05]),
    );
    const mmm = traco(
      9,
      Array.from({ length: 200 }, (_, i): P => [i * 0.6, 60 + 14 * Math.sin(i / 6)]),
    );
    for (const r of [risco, sublinhado, mmm]) expect(apagadosPor(r, palavra, 12)).toEqual([]);
    expect(apagadosPor({ ...traco(9, deitado), caneta: "marca" }, palavra, 12)).toEqual([]);
  });
});

describe("formaDoArrasto (ferramenta de formas)", () => {
  it("o círculo ocupa o retângulo do arrasto, em qualquer direção", () => {
    const f = formaDoArrasto("elipse", [10, 10], [-30, 50], false);
    expect(f).toEqual({ tipo: "elipse", cx: -10, cy: 30, a: 20, b: 20, ang: 0 });
    const g = formaDoArrasto("elipse", [0, 0], [100, 40], false);
    expect(g).toMatchObject({ cx: 50, cy: 20, a: 50, b: 20 });
  });

  it("proporcional vira círculo e quadrado, com o lado do maior arrasto", () => {
    expect(formaDoArrasto("elipse", [0, 0], [100, 40], true)).toMatchObject({ cx: 50, cy: 50, a: 50, b: 50 });
    const q = formaDoArrasto("retangulo", [0, 0], [-30, 80], true);
    expect(q).toEqual({
      tipo: "poligono",
      cantos: [
        [-80, 0],
        [0, 0],
        [0, 80],
        [-80, 80],
      ],
    });
  });

  it("triângulo e losango saem inscritos no retângulo", () => {
    expect(formaDoArrasto("triangulo", [0, 0], [20, 10], false)).toEqual({
      tipo: "poligono",
      cantos: [
        [10, 0],
        [20, 10],
        [0, 10],
      ],
    });
    const l = formaDoArrasto("losango", [0, 0], [20, 10], false);
    expect(l?.tipo === "poligono" && l.cantos).toEqual([
      [10, 0],
      [20, 5],
      [10, 10],
      [0, 5],
    ]);
  });

  it("a reta vai de um ponto ao outro e encaixa em ângulo redondo se proporcional", () => {
    expect(formaDoArrasto("reta", [0, 0], [30, 4], false)).toEqual({ tipo: "reta", de: [0, 0], ate: [30, 4] });
    const r = formaDoArrasto("reta", [0, 0], [30, 2], true);
    expect(r?.tipo === "reta" && r.ate[1]).toBeCloseTo(0, 6);
    expect(r?.tipo === "reta" && r.ate[0]).toBeCloseTo(Math.hypot(30, 2), 6);
  });

  it("a seta é a haste e duas hastes da ponta, e acaba na ponta", () => {
    const f = formaDoArrasto("seta", [0, 0], [100, 0], false);
    expect(f?.tipo).toBe("caminho");
    if (f?.tipo !== "caminho") return;
    expect(f.pontos).toHaveLength(5);
    expect(f.pontos[1]).toEqual([100, 0]);
    expect(f.pontos[3]).toEqual([100, 0]);
    // as pontas ficam para trás da ponta, uma de cada lado da haste
    expect(f.pontos[2][0]).toBeLessThan(100);
    expect(f.pontos[2][1]).toBeCloseTo(-f.pontos[4][1], 6);
  });

  it("sem tamanho não há forma", () => {
    expect(formaDoArrasto("elipse", [5, 5], [5, 5], false)).toBeNull();
    expect(formaDoArrasto("retangulo", [5, 5], [50, 5], false)).toBeNull();
    expect(formaDoArrasto("seta", [5, 5], [5, 5], false)).toBeNull();
  });

  it("o traço da forma tem a espessura e a opacidade do molde", () => {
    const molde = moldeDaForma({ id: 0, caneta: "lapis", cor: 0x112233, largura: 3 }, 100, 200, 1.5, 0.6);
    const f = formaDoArrasto("seta", [0, 0], [50, 0], false);
    if (!f) throw new Error("sem forma");
    const t = tracoDaForma(f, molde, 0.05);
    expect([t.ox, t.oy, t.caneta, t.cor]).toEqual([100, 200, "lapis", 0x112233]);
    for (let i = 0; i < t.pts.length; i += POR_PONTO) {
      expect(t.pts[i + 2]).toBeCloseTo(1.5, 5);
      expect(t.pts[i + 3]).toBeCloseTo(0.6, 5);
    }
    // sai da origem do traço, passa pela ponta e volta: a caixa pega os 50 de comprimento
    expect(t.caixa[2] - t.caixa[0]).toBeGreaterThan(50);
  });
});
