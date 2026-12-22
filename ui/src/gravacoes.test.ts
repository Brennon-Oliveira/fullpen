import { expect, it, vi } from "vitest";
import { gravarTudo, registrarGravacao } from "./gravacoes";

it("espera todos, mesmo quando um falha, e então rejeita", async () => {
  const outro = vi.fn(async () => {});
  const tirar = registrarGravacao(async () => {
    throw new Error("disco");
  });
  registrarGravacao(outro);
  await expect(gravarTudo()).rejects.toThrow("disco");
  expect(outro).toHaveBeenCalledOnce();
  tirar();
  await expect(gravarTudo()).resolves.toBeUndefined();
});
