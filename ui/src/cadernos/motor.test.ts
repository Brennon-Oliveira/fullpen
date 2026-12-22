import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aproximar, arrastar, ESCALA_MAX, enquadrar } from "./camera";
import { Documento } from "./documento";
import { Gravador, GravadorInteiro } from "./gravador";
import { blocosDe, comFolha, dispor, ladoDaFolha, nivelPara, semFolha, visiveis } from "./paginas";
import { type Amostra, type Estilo, Pena, simplificar } from "./pena";
import {
  caixaDe,
  codificarLote,
  decodificarTracos,
  dentroDoLaco,
  deslocar,
  POR_PONTO,
  type Traco,
  toca,
} from "./traco";

const CADERNO = "67e55044-10b1-426f-9247-bb680e5fe0c8";
const estilo: Estilo = { caneta: "tinteiro", cor: 0x112233, largura: 3 };

function reta(id: number, x0: number, y0: number, x1: number, y1: number): Traco {
  const pts = new Float32Array([0, 0, 1, 1, 0, x1 - x0, y1 - y0, 1, 1, 10]);
  return { id, caneta: "esfera", cor: 0, largura: 2, ox: x0, oy: y0, pts, caixa: caixaDe(x0, y0, pts) };
}

function escrever(amostras: Partial<Amostra>[], escala = 1, e = estilo): Traco {
  const completas = amostras.map((a, i) => ({ x: 0, y: 0, pressao: 0.5, inclinacao: 0, t: i * 4, ...a }));
  const p = new Pena(e, escala, completas[0]);
  for (const a of completas.slice(1)) p.adicionar(a);
  return p.terminar(1);
}

describe("traço", () => {
  it("vai e volta do binário sem perder nada, longe da origem inclusive", () => {
    const t = { ...reta(7, 1e9 + 0.25, -3e9, 1e9 + 5, -3e9 + 5), caneta: "lapis" as const, cor: 0xfa3b01 };
    const lote = codificarLote(CADERNO, [t, reta(9, 0, 0, 1, 1)], [3, 4]);
    expect([...lote.slice(0, 4)]).toEqual([0x67, 0xe5, 0x50, 0x44]);
    expect(lote[16]).toBe(1);
    const tam = new DataView(lote.buffer).getUint32(17, true);
    const volta = decodificarTracos(lote.slice(21, 21 + tam).buffer);
    expect(volta[0]).toEqual(t);
    expect(volta.map((v) => v.id)).toEqual([7, 9]);
    expect([...lote.slice(21 + tam)]).toEqual([2, 8, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0]);
  });

  it("a borracha pega o traço no meio do segmento e em movimento rápido", () => {
    const t = reta(1, 0, 0, 100, 0);
    expect(toca(t, 50, 3, 50, 3, 3)).toBe(true);
    expect(toca(t, 50, 9, 50, 9, 3)).toBe(false);
    expect(toca(t, 50, -200, 50, 200, 1)).toBe(true); // atravessou entre duas amostras
  });

  it("o laço pega o que está na maior parte dentro", () => {
    const quadrado = [0, 0, 10, 0, 10, 10, 0, 10];
    expect(dentroDoLaco(reta(1, 2, 2, 8, 8), quadrado)).toBe(true);
    expect(dentroDoLaco(reta(1, 5, 5, 50, 50), quadrado)).toBe(false);
    expect(dentroDoLaco(reta(1, 20, 20, 30, 30), quadrado)).toBe(false);
  });
});

describe("pena", () => {
  it("um toque vira um ponto visível", () => {
    const t = escrever([{ x: 5, y: 5 }]);
    expect(t.pts.length).toBeGreaterThanOrEqual(POR_PONTO);
    expect(t.pts[2]).toBeGreaterThan(0.5);
  });

  it("começa e termina exatamente onde a caneta tocou e subiu", () => {
    const t = escrever(Array.from({ length: 60 }, (_, i) => ({ x: i * 4, y: Math.sin(i / 5) * 40 })));
    const n = t.pts.length;
    expect([t.ox, t.oy, t.pts[0], t.pts[1]]).toEqual([0, 0, 0, 0]);
    expect(t.pts[n - POR_PONTO]).toBeCloseTo(59 * 4, 3);
    expect(t.pts[n - POR_PONTO + 1]).toBeCloseTo(Math.sin(59 / 5) * 40, 3);
  });

  it("escrevendo rápido, fica a menos de 1,5 px do caminho da mão", () => {
    // 1200 px/s a 240 Hz, num círculo de raio 60
    const passo = 5 / 60;
    const t = escrever(
      Array.from({ length: 150 }, (_, i) => ({
        x: 60 * Math.cos(i * passo),
        y: 60 * Math.sin(i * passo),
        t: i * (1000 / 240),
      })),
    );
    let pior = 0;
    for (let i = 0; i < t.pts.length; i += POR_PONTO)
      pior = Math.max(pior, Math.abs(Math.hypot(t.pts[i] + t.ox, t.pts[i + 1] + t.oy) - 60));
    expect(pior).toBeLessThan(1.5);
  });

  it("tira o tremor de uma linha lenta", () => {
    const tremor = (i: number) => (i % 2 ? 0.6 : -0.6);
    const t = escrever(Array.from({ length: 200 }, (_, i) => ({ x: i * 0.4, y: tremor(i) })));
    let soma = 0;
    let n = 0;
    for (let i = 10 * POR_PONTO; i < t.pts.length - POR_PONTO; i += POR_PONTO) {
      soma += Math.abs(t.pts[i + 1] + t.oy);
      n++;
    }
    if (n) expect(soma / n).toBeLessThan(0.3);
  });

  it("a pressão engrossa, e sem degrau", () => {
    const t = escrever(Array.from({ length: 100 }, (_, i) => ({ x: i * 2, pressao: i < 50 ? 0.2 : 0.9 })));
    const n = t.pts.length;
    expect(t.pts[n - POR_PONTO + 2]).toBeGreaterThan(t.pts[2] * 1.8);
    for (let i = POR_PONTO; i < n; i += POR_PONTO) {
      const dx = t.pts[i] - t.pts[i - POR_PONTO];
      expect(Math.abs(t.pts[i + 2] - t.pts[i + 2 - POR_PONTO])).toBeLessThan(0.15 + dx * 0.4);
    }
  });

  it("ignora amostra com tempo para trás", () => {
    const t = escrever([{ x: 0 }, { x: 10 }, { x: 900, t: 1 }, { x: 20, t: 12 }]);
    expect(t.caixa[2]).toBeLessThan(30);
  });

  it("simplificar respeita a tolerância e encolhe a reta para dois pontos", () => {
    const pts = new Float32Array(100 * POR_PONTO);
    for (let i = 0; i < 100; i++) pts.set([i, 0, 1, 1, i], i * POR_PONTO);
    expect(simplificar(pts, 0.05).length).toBe(2 * POR_PONTO);
    pts[50 * POR_PONTO + 1] = 1;
    expect(simplificar(pts, 0.05).length).toBe(5 * POR_PONTO);
  });
});

describe("câmera", () => {
  it("o zoom deixa parado o ponto sob o cursor, até no limite", () => {
    const c = { x: 1e7, y: -5, escala: 1 };
    for (const f of [1.3, 0.2, 1000]) {
      const d = aproximar(c, f, 300, 200);
      expect(d.x + 300 / d.escala).toBeCloseTo(c.x + 300, 6);
      expect(d.y + 200 / d.escala).toBeCloseTo(c.y + 200, 6);
      expect(d.escala).toBeLessThanOrEqual(ESCALA_MAX);
    }
    expect(arrastar({ x: 0, y: 0, escala: 2 }, 10, -4)).toEqual({ x: -5, y: 2, escala: 2 });
  });

  it("enquadra centralizado", () => {
    const c = enquadrar([0, 0, 1000, 500], 580, 580);
    expect(c.escala).toBeCloseTo(0.5);
    expect(c.x + 290 / c.escala).toBeCloseTo(500);
    expect(c.y + 290 / c.escala).toBeCloseTo(250);
  });
});

describe("documento", () => {
  it("desfaz e refaz criar, mover e apagar", () => {
    const d = new Documento([reta(4, 0, 0, 1, 1)]);
    expect(d.novaId()).toBe(5);
    const [a] = d.tracos.values();
    const mudancas: unknown[] = [];
    d.aoMudar((m) => mudancas.push([m.removidos, m.gravados.map((t) => t.id)]));
    d.editar([a], [deslocar(a, 10, 0)]);
    d.editar([deslocar(a, 10, 0)], []);
    expect(d.tracos.size).toBe(0);
    d.desfazer();
    expect(d.tracos.get(4)?.ox).toBe(10);
    d.desfazer();
    expect(d.tracos.get(4)?.ox).toBe(0);
    expect(d.podeDesfazer).toBe(false);
    d.refazer();
    d.refazer();
    expect([d.tracos.size, d.podeRefazer]).toEqual([0, false]);
    expect(mudancas).toEqual([
      [[], [4]],
      [[4], []],
      [[], [4]],
      [[], [4]],
      [[], [4]],
      [[4], []],
    ]);
  });
});

describe("excluir folha", () => {
  const pdf = { largura: 800, altura: 1000 };
  const vazia = { ...pdf, branca: true };

  it("tira do meio sem trocar as páginas do PDF, e desfazer devolve a lista", () => {
    const antes = [pdf, vazia, pdf];
    const sem = semFolha(antes, 0);
    expect(sem).toEqual([vazia, { ...pdf, fonte: { arquivo: 0, pagina: 2 } }]);
    expect(comFolha(sem, { indice: 0, antes })).toEqual([pdf, ...sem]);
  });

  it("a folha volta ao mesmo lugar mesmo que as vazias antes dela tenham sumido", () => {
    const antes = [vazia, { ...vazia, altura: 500 }, { ...vazia, altura: 700 }];
    expect(comFolha([vazia], { indice: 2, antes })).toEqual(antes);
  });

  it("nunca deixa o caderno sem folha", () => {
    expect(semFolha([{ ...pdf, papel: "liso" }], 0)).toEqual([{ ...vazia, papel: "liso" }]);
  });

  it("o traço é da folha em que está o meio dele; fora do caderno, da ponta", () => {
    const f = dispor([vazia, vazia, vazia]); // 0 a 1000, 1028 a 2028, 2056 a 3056
    const lado = (i: number, y0: number, y1: number) => ladoDaFolha(f, i, [0, y0, 10, y1]);
    expect([lado(1, 900, 1100), lado(1, 1000, 1040), lado(1, 2020, 2060)]).toEqual([-1, 0, 0]);
    expect([lado(1, 2030, 2060), lado(0, -90, -50), lado(2, 4000, 4010)]).toEqual([1, 0, 0]);
    // cada traço é de uma folha só
    for (let y = -50; y < 3200; y += 7) expect([0, 1, 2].filter((i) => lado(i, y, y) === 0)).toHaveLength(1);
  });

  it("o histórico leva a folha junto com a tinta, até sem tinta nenhuma", () => {
    const d = new Documento();
    const vistas: unknown[] = [];
    d.aoMudar((m) => vistas.push(m.folha?.volta));
    d.editar([], [], { indice: 1, antes: [vazia, vazia] });
    d.desfazer();
    d.refazer();
    expect(vistas).toEqual([false, true, false]);
  });
});

describe("gravador", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("junta um lote e só manda o estado final de cada traço", async () => {
    const enviar = vi.fn(async (_g: Traco[], _r: number[]) => {});
    const g = new Gravador(enviar, vi.fn());
    g.mudou({ removidos: [], gravados: [reta(1, 0, 0, 1, 1), reta(2, 0, 0, 1, 1)] });
    g.mudou({ removidos: [1], gravados: [] });
    await vi.advanceTimersByTimeAsync(300);
    expect(enviar).toHaveBeenCalledOnce();
    expect(enviar.mock.calls[0][0].map((t) => t.id)).toEqual([2]);
    expect(enviar.mock.calls[0][1]).toEqual([1]);
  });

  it("falha volta para a fila, avisa uma vez e não atropela o mais novo", async () => {
    let falhar = true;
    const enviados: [number, number][][] = [];
    const avisar = vi.fn();
    const g = new Gravador(async (gravar) => {
      if (falhar) throw new Error("disco cheio");
      enviados.push(gravar.map((t) => [t.id, t.ox]));
    }, avisar);
    g.mudou({ removidos: [], gravados: [reta(1, 0, 0, 1, 1), reta(2, 0, 0, 1, 1)] });
    const primeira = g.gravar();
    g.mudou({ removidos: [], gravados: [reta(1, 50, 0, 1, 1)] });
    await expect(primeira).rejects.toThrow();
    await expect(g.gravar()).rejects.toThrow();
    expect(avisar).toHaveBeenCalledOnce();
    falhar = false;
    await vi.advanceTimersByTimeAsync(3100);
    expect(enviados).toEqual([
      [
        [1, 50],
        [2, 0],
      ],
    ]);
    await g.gravar();
    expect(enviados).toHaveLength(1);
  });

  it("o que vai inteiro leva o estado de agora, e insiste depois de falhar", async () => {
    let agora = "a";
    let falhar = true;
    const enviados: string[] = [];
    const avisar = vi.fn();
    const g = new GravadorInteiro(async () => {
      if (falhar) throw new Error("disco cheio");
      enviados.push(agora);
    }, avisar);
    await g.gravar();
    g.mudou();
    await expect(g.gravar()).rejects.toThrow();
    await expect(g.gravar()).rejects.toThrow();
    expect(avisar).toHaveBeenCalledOnce();
    agora = "b";
    falhar = false;
    await vi.advanceTimersByTimeAsync(3100);
    await g.gravar();
    expect(enviados).toEqual(["b"]);
  });
});

describe("páginas do PDF", () => {
  it("dispor é o mesmo do Rust, que já grava a tinta importada no lugar", () => {
    // os mesmos números estão no teste de crates/core/src/cadernos.rs
    const p = dispor([
      { largura: 800, altura: 1000 },
      { largura: 600, altura: 400, branca: true },
    ]);
    expect(p.map((f) => [f.x, f.y, f.branca === true])).toEqual([
      [-400, 0, false],
      [-300, 1028, true],
    ]);
  });

  const folhas = dispor(Array.from({ length: 300 }, () => ({ largura: 800, altura: 1000 })));

  it("acha só as visíveis", () => {
    expect(visiveis(folhas, { x: -400, y: 1500, escala: 1 }, 800, 700)).toEqual([1, 2]);
    expect(visiveis(folhas, { x: 5000, y: 0, escala: 1 }, 800, 700)).toEqual([]);
  });

  it("os blocos cobrem a janela inteira e respeitam a borda da página", () => {
    const c = { x: -400, y: 0, escala: 2 };
    const b = blocosDe(0, folhas[0], c, 1600, 900, 1);
    const area = b.reduce((s, x) => s + x.largura * x.altura, 0);
    expect(area).toBeGreaterThanOrEqual(800 * 450);
    expect(Math.max(...b.map((x) => x.x + x.largura))).toBe(800);
    expect(Math.max(...b.map((x) => x.larguraPx))).toBeLessThanOrEqual(512);
  });

  it("de longe usa só a base; de perto o nível tem teto", () => {
    expect(blocosDe(0, folhas[0], { x: -400, y: 0, escala: 0.3 }, 800, 600, 1)).toEqual([]);
    expect(nivelPara(1)).toBe(1);
    expect(nivelPara(1.5)).toBe(2);
    expect(nivelPara(500)).toBe(16);
  });
});
