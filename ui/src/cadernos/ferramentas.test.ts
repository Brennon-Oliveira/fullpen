// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { controle } from "./controle";
import * as f from "./ferramentas";
import { comFirmeza, ponta } from "./pena";

describe("tamanho em número", () => {
  it("vai e volta sem mudar, em toda a faixa", () => {
    for (const c of ["tinteiro", "esfera", "lapis", "marca", "borracha"] as const)
      for (let n = 1; n <= f.NIVEL_MAX; n++) expect(f.nivelDaLargura(c, f.larguraDoNivel(c, n))).toBe(n);
  });
});

describe("escolhas lembradas", () => {
  it("as de uma versão antiga ficam, e o que falta ou não serve vem do padrão", () => {
    const antigas = {
      ferramenta: "borracha",
      cores: { tinteiro: 1, esfera: 2, lapis: 3, marca: 4 },
      larguras: { tinteiro: 6, esfera: 1.4, lapis: 5, marca: 34 },
      dedo: true,
      formas: false,
      borracha: 9999,
      favoritas: [{ caneta: "pincel" }, { caneta: "lapis", cor: 5, largura: 2, pressao: 80 }],
    };
    const e = f.lerEscolhas(antigas);
    expect(e).toMatchObject({ ferramenta: "borracha", cores: antigas.cores, larguras: antigas.larguras, dedo: true });
    expect([e.formas, e.borracha, e.firmeza, e.pressoes.lapis]).toEqual([false, 18, 50, 50]);
    expect(e.favoritas).toEqual([antigas.favoritas[1]]);
    expect(f.lerEscolhas(null).ferramenta).toBe("tinteiro");
  });
});

describe("ferramenta de formas", () => {
  it("escolhas de uma versão sem ela ficam no padrão; valor inválido também", () => {
    expect(f.lerEscolhas({}).forma).toBe("elipse");
    expect(f.lerEscolhas({}).proporcional).toBe(false);
    expect(f.lerEscolhas({ forma: "seta", proporcional: true })).toMatchObject({ forma: "seta", proporcional: true });
    expect(f.lerEscolhas({ forma: "estrela", proporcional: "sim" })).toMatchObject({
      forma: "elipse",
      proporcional: false,
    });
    expect(f.lerEscolhas({ ferramenta: "forma" }).ferramenta).toBe("forma");
  });

  it("cor e tamanho mudam a tinta da última caneta sem tirar a ferramenta da mão", () => {
    f.escolher("lapis");
    f.escolher("forma");
    f.definirCor(0xff0000);
    f.definirLargura(7);
    expect(f.ferramenta()).toBe("forma");
    expect(f.estilo()).toMatchObject({ caneta: "lapis", cor: 0xff0000, largura: 7 });
    f.escolher("tinteiro");
  });

  it("fica na barra depois do texto, sem mudar o número das outras", () => {
    expect(f.FERRAMENTAS.indexOf("forma")).toBe(f.FERRAMENTAS.length - 1);
    expect(f.FERRAMENTAS.indexOf("texto")).toBe(7);
    expect(f.temOpcoes("forma")).toBe(true);
    expect(f.seleciona("forma")).toBe(false);
  });
});

it("tinta escura clareia no papel escuro", () => {
  // os mesmos números estão em crates/core/src/exportar/tests.rs
  expect(f.corNaTela(0x1b1f27, true)).toBe((225 << 16) | (225 << 8) | 227);
  expect(f.corNaTela(0x1b1f27, false)).toBe(0x1b1f27);
});

describe("favoritas", () => {
  beforeEach(() => {
    while (f.favoritas().length) f.tirarFavorita(0);
    f.escolher("tinteiro");
  });

  it("guarda a caneta como está e a devolve inteira, sem mexer nas outras", () => {
    f.definirCor(0xff0000);
    f.definirLargura(9);
    f.definirPressao(80);
    f.alternarFavorita();
    expect(f.favoritaNaMao()).toBe(0);
    f.definirCor(0x00ff00);
    f.definirPressao(10);
    expect(f.favoritaNaMao()).toBe(-1);
    f.escolher("lapis");
    const lapis = f.estilo();
    f.usarFavorita(f.favoritas()[0]);
    expect([f.ferramenta(), f.estilo()]).toEqual([
      "tinteiro",
      { caneta: "tinteiro", cor: 0xff0000, largura: 9, pressao: 80 },
    ]);
    f.escolher("lapis");
    expect(f.estilo()).toEqual(lapis);
  });

  it("para no limite, e a mesma caneta não entra duas vezes", () => {
    f.alternarFavorita();
    f.alternarFavorita();
    expect(f.favoritas()).toHaveLength(0);
    for (let i = 0; i < f.FAVORITAS_MAX + 3; i++) {
      f.definirLargura(1 + i);
      f.alternarFavorita();
    }
    expect(f.favoritas()).toHaveLength(f.FAVORITAS_MAX);
  });

  it("a cor escolhida com o texto na mão é do texto", () => {
    const caneta = f.estilo().cor;
    f.escolher("texto");
    f.definirCor(0x123456);
    expect([f.ferramenta(), f.corAtual(), f.estilo().cor]).toEqual(["texto", 0x123456, caneta]);
  });
});

describe("pressão", () => {
  const raio = (caneta: "tinteiro" | "esfera", pressao: number | undefined, p: number) =>
    ponta({ caneta, cor: 0, largura: 10, pressao }, p, 0, 0).raio;

  it("no meio é como sempre foi; em zero, o traço é igual; no máximo, varia mais", () => {
    for (const p of [0, 0.2, 0.5, 1]) {
      expect(raio("tinteiro", 50, p)).toBe(raio("tinteiro", undefined, p));
      expect(raio("tinteiro", 0, p)).toBe(raio("tinteiro", 50, 0.5));
    }
    for (const c of ["tinteiro", "esfera"] as const) {
      const varia = (n: number) => raio(c, n, 0.8) - raio(c, n, 0.3);
      expect(varia(100)).toBeGreaterThan(varia(50));
    }
  });

  it("a firmeza muda a força necessária, e as pontas ficam onde estão", () => {
    expect(comFirmeza(0.37, 50)).toBe(0.37);
    expect(comFirmeza(0.3, 0)).toBeGreaterThan(0.5);
    expect(comFirmeza(0.3, 100)).toBeLessThan(0.1);
    for (const n of [0, 50, 100]) expect([comFirmeza(0, n), comFirmeza(1, n)]).toEqual([0, 1]);
  });
});

describe("ajuste numérico", () => {
  it("escrever um número fora da faixa espera, e ao sair para no limite", () => {
    const aoMudar = vi.fn();
    const c = controle({ rotulo: "Tamanho", min: 8, max: 120, valor: 20, aoMudar });
    const [numero, barra] = c.el.querySelectorAll("input");
    const escrever = (v: string, evento: string) => {
      numero.value = v;
      numero.dispatchEvent(new Event(evento));
    };
    escrever("1", "input");
    expect(aoMudar).not.toHaveBeenCalled();
    escrever("18", "input");
    expect([aoMudar.mock.lastCall, barra.value]).toEqual([[18], "18"]);
    escrever("999", "change");
    expect([aoMudar.mock.lastCall, numero.value]).toEqual([[120], "120"]);
    escrever("", "change");
    expect(numero.value).toBe("120");
  });
});
