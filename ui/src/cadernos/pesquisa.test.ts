// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Achado, Lugar, Pesquisa } from "../api";
import { Localizar, maisPerto } from "./localizar";
import { linhasDe, PesquisaNosCadernos, ressalva } from "./pesquisa";

const lugar = (linha: string, x = 0, y = 0): Lugar => ({ linha, caixa: [x, y, x + 10, y + 10], parecido: false });
const achado = (lugares: Lugar[]): Achado => ({
  caderno: { id: "c", titulo: "Nota", criadoEm: 0, alteradoEm: 0, papel: "liso", tipo: "folhas", cor: "branca" },
  noTitulo: false,
  lugares,
});
const resposta = (...lugares: Lugar[]): Pesquisa => ({
  achados: lugares.length ? [achado(lugares)] : [],
  faltam: 0,
  disponivel: true,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const digitar = async (raiz: HTMLElement, texto: string) => {
  const input = raiz.querySelector("input") as HTMLInputElement;
  input.value = texto;
  input.dispatchEvent(new Event("input"));
  await vi.advanceTimersByTimeAsync(200);
};

describe("resultados", () => {
  it("a linha com o termo duas vezes aparece uma vez só", () => {
    expect(linhasDe(achado([lugar("a a"), lugar("a a", 20), lugar("b")]))).toEqual([
      [0, "a a"],
      [2, "b"],
    ]);
  });

  it("avisa quando o resultado pode estar incompleto", () => {
    expect(ressalva(resposta())).toBe("");
    expect(ressalva({ ...resposta(), faltam: 3 })).toContain("3");
    expect(ressalva({ ...resposta(), faltam: 3, disponivel: false })).toContain("títulos");
  });

  it("da biblioteca, abre o caderno no trecho clicado, e limpar o campo devolve os cartões", async () => {
    const acoes = {
      procurar: vi.fn(async () => resposta(lugar("um"), lugar("dois"), lugar("três"), lugar("quatro"))),
      abrir: vi.fn(),
      irPara: vi.fn(),
      ativa: vi.fn(),
      pastas: vi.fn(() => [{ id: "p", nome: "Aulas" }]),
      caminho: vi.fn((id: string | null) => (id ? "Escola › Aulas" : "")),
      pastaDe: vi.fn(() => "p"),
      abrirPasta: vi.fn(),
      falhou: vi.fn(),
    };
    const p = new PesquisaNosCadernos(acoes);
    await digitar(p.campo, " x ");
    expect(acoes.procurar).toHaveBeenCalledWith("x");
    expect(p.el.querySelector(".achado-nome")?.textContent).toContain("Escola › Aulas");
    p.el.querySelector<HTMLButtonElement>(".achado-pasta")?.click();
    expect(acoes.abrirPasta).toHaveBeenCalledWith("p");
    const linhas = [...p.el.querySelectorAll<HTMLButtonElement>(".achado-linha")];
    expect(linhas.map((l) => l.textContent)).toEqual(["um", "dois", "três", "e mais 1"]);
    linhas[1].click();
    expect(acoes.irPara).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c" }), "x", 1);
    await digitar(p.campo, "");
    expect(p.el.hidden).toBe(true);
    expect(acoes.ativa).toHaveBeenLastCalledWith(false);
  });
});

describe("procura no caderno", () => {
  const montar = (r: Pesquisa) => {
    const acoes = { procurar: vi.fn(async () => r as Pesquisa | null), realcar: vi.fn(), falhou: vi.fn() };
    const l = new Localizar(acoes);
    document.body.append(l.el);
    return { l, acoes };
  };

  it("começa no resultado pedido, anda em volta e limpa ao fechar", async () => {
    const { l, acoes } = montar(resposta(lugar("a"), lugar("b", 0, 50), lugar("c", 0, 90)));
    l.abrir("x", 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(acoes.realcar).toHaveBeenLastCalledWith(expect.any(Array), 2, true);
    expect(l.el.textContent).toContain("3 de 3");
    l.andar(1);
    expect(acoes.realcar).toHaveBeenLastCalledWith(expect.any(Array), 0, true);
    l.andar(-1);
    expect(acoes.realcar).toHaveBeenLastCalledWith(expect.any(Array), 2, true);
    l.el.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "F3" }));
    expect(acoes.realcar).toHaveBeenLastCalledWith(expect.any(Array), 0, true);
    l.fechar();
    expect(acoes.realcar).toHaveBeenLastCalledWith([], -1, false);
    expect(l.aberto).toBe(false);
  });

  it("a escrita relida não tira a pessoa do lugar", async () => {
    const { l, acoes } = montar(resposta(lugar("a"), lugar("b", 0, 50)));
    l.abrir("x", 1);
    await vi.advanceTimersByTimeAsync(0);
    acoes.procurar.mockResolvedValue(resposta(lugar("novo", 0, -50), lugar("a"), lugar("b", 0, 51)));
    l.refazer();
    await vi.advanceTimersByTimeAsync(0);
    expect(acoes.realcar).toHaveBeenLastCalledWith(expect.any(Array), 2, false);
  });

  it("resposta que chega depois de fechar é ignorada", async () => {
    const { l, acoes } = montar(resposta(lugar("a")));
    l.abrir("x");
    l.fechar();
    await vi.advanceTimersByTimeAsync(0);
    expect(acoes.realcar).toHaveBeenLastCalledWith([], -1, false);
  });

  it("sem nada, não há da vez", () => {
    expect(maisPerto([], undefined)).toBe(-1);
    expect(maisPerto([lugar("a")], undefined)).toBe(0);
  });
});
