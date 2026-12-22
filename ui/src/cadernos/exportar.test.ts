// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import type { Caderno, Salvo } from "../api";

let avisar = () => {};
const cadernoExportar = vi.fn();
vi.mock("../api", () => ({ api: { cadernoExportar: (...a: unknown[]) => cadernoExportar(...a) } }));
vi.mock("../events", () => ({
  CADERNO_EXPORTANDO: "x",
  listenHere: async (_: string, fn: () => void) => {
    avisar = fn;
    return () => {};
  },
}));

import { exportar } from "./exportar";

const c = { id: "c", titulo: "Aula" } as Caderno;
const avisos = () => [...document.querySelectorAll(".toast")].map((e) => e.textContent);
beforeEach(() => document.body.replaceChildren());

it("faz uma por vez, e o aviso de andamento some no fim", async () => {
  let terminar = (_: Salvo | null) => {};
  cadernoExportar.mockImplementation(() => new Promise((r) => (terminar = r)));
  const primeira = exportar(c, "png", 1);
  await exportar(c, "pdf");
  await vi.waitFor(() => expect(cadernoExportar).toHaveBeenCalledTimes(1));
  expect(cadernoExportar.mock.calls[0].slice(0, 4)).toEqual(["c", "png", 1, "Aula - folha 2"]);
  avisar();
  expect(avisos()).toHaveLength(1);
  terminar({ arquivo: "a.png", paginas: 1, fora: 2 });
  await primeira;
  expect(avisos()).toEqual(["“a.png” foi salvo. O que está fora das folhas não entrou."]);
});

it("desistir ou falhar não deixa aviso nem impede a próxima", async () => {
  cadernoExportar.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("disco"));
  await exportar(c, "pdf");
  await expect(exportar(c, "pdf")).rejects.toThrow("disco");
  cadernoExportar.mockResolvedValueOnce({ arquivo: "b.pdf", paginas: 1, fora: 0 });
  await exportar(c, "pdf");
  expect(avisos()).toEqual(["“b.pdf” foi salvo."]);
});
