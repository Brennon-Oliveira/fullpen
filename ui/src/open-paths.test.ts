import { describe, expect, it } from "vitest";
import { createDrain } from "./open-paths";

describe("retirada da fila de caminhos", () => {
  it("entrega o lote ao handler e conta os caminhos", async () => {
    const lotes = [["a", "b"]];
    const got: string[][] = [];
    const drain = createDrain(
      async () => lotes.shift() ?? [],
      (p) => void got.push(p),
    );
    expect(await drain()).toBe(2);
    expect(got).toEqual([["a", "b"]]);
  });

  it("fila vazia não chama o handler", async () => {
    let chamadas = 0;
    const drain = createDrain(
      async () => [],
      () => void chamadas++,
    );
    expect(await drain()).toBe(0);
    expect(chamadas).toBe(0);
  });

  it("aviso durante o trabalho repete a retirada ao fim, sem rodar dois lotes juntos", async () => {
    const lotes = [["a"], ["b"]];
    const log: string[] = [];
    let ativo = 0;
    let drain: () => Promise<number> = async () => 0;
    drain = createDrain(
      async () => lotes.shift() ?? [],
      async (p) => {
        ativo++;
        expect(ativo).toBe(1);
        log.push(`inicio ${p[0]}`);
        if (p[0] === "a") void drain(); // outro aviso chega enquanto o primeiro lote é aberto
        await new Promise((r) => setTimeout(r, 5));
        log.push(`fim ${p[0]}`);
        ativo--;
      },
    );
    expect(await drain()).toBe(2);
    expect(log).toEqual(["inicio a", "fim a", "inicio b", "fim b"]);
  });
});
