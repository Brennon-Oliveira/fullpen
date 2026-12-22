import { expect, it } from "vitest";
import type { Caderno, Pasta, Pastas } from "../api";
import { cadernosDe, caminhoEmTexto, destinos, filhas, procurarPastas } from "./pastas";

const pasta = (id: string, nome: string, mae?: string): Pasta => ({ id, nome, mae });
const p: Pastas = {
  itens: [
    pasta("f", "Faculdade"),
    pasta("c", "Cálculo 10", "f"),
    pasta("a", "Cálculo 2", "f"),
    pasta("l", "Listas", "c"),
    pasta("x", "Perdida", "sumiu"),
  ],
  onde: { um: "c", dois: "sumiu" },
};
const ids = (ps: { id: string }[]) => ps.map((x) => x.id);

it("lista por nome, com número na ordem certa, e o que perdeu a pasta volta à raiz", () => {
  expect(ids(filhas(p, null))).toEqual(["f", "x"]);
  expect(ids(filhas(p, "f"))).toEqual(["a", "c"]);
  const cadernos = ["um", "dois", "tres"].map((id) => ({ id }) as Caderno);
  expect(ids(cadernosDe(p, cadernos, null))).toEqual(["dois", "tres"]);
  expect(ids(cadernosDe(p, cadernos, "c"))).toEqual(["um"]);
});

it("mostra o caminho, mesmo com uma volta no arquivo", () => {
  expect(caminhoEmTexto(p, "l")).toBe("Faculdade › Cálculo 10 › Listas");
  expect(caminhoEmTexto(p, null)).toBe("");
  const volta: Pastas = { itens: [pasta("1", "1", "2"), pasta("2", "2", "1")], onde: {} };
  expect(caminhoEmTexto(volta, "1")).toBe("2 › 1");
});

it("uma pasta não pode ir para dentro dela mesma", () => {
  expect(ids(destinos(p))).toEqual(["f", "a", "c", "l", "x"]);
  expect(ids(destinos(p, "c"))).toEqual(["f", "a", "x"]);
});

it("procura pelo nome sem ligar para acento, maiúscula nem ordem", () => {
  expect(ids(procurarPastas(p, "10 calc"))).toEqual(["c"]);
  expect(ids(procurarPastas(p, "CÁLCULO"))).toEqual(["a", "c"]);
  expect(procurarPastas(p, "  ")).toEqual([]);
});
