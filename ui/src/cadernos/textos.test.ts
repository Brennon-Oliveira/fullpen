import { describe, expect, it } from "vitest";
import type { Texto } from "../api";
import { Documento } from "./documento";
import { LARGURA_MIN, larguraNova, quebrar, textoEm } from "./textos";

const texto = (id: number, x = 0, y = 0): Texto => ({
  id,
  x,
  y,
  largura: 100,
  altura: 20,
  tamanho: 20,
  cor: 0,
  texto: `t${id}`,
});

describe("texto digitado", () => {
  it("quebra nos espaços, e a palavra só quando ela não cabe", () => {
    const q = (s: string, n: number) => quebrar(s, n, (x) => x.length);
    expect(q("uma casa azul", 8)).toEqual(["uma casa", "azul"]);
    expect(q("a\n\nb", 8)).toEqual(["a", "", "b"]);
    expect(q("abcdefghij kl", 4)).toEqual(["abcd", "efgh", "ij", "kl"]);
    expect(q("", 4)).toEqual([""]);
  });

  it("o toque acha o que está por cima, com folga", () => {
    const ts = [texto(1), texto(2, 50, 10)];
    expect(textoEm(ts, 60, 15, 0)?.id).toBe(2);
    expect(textoEm(ts, 10, 5, 0)?.id).toBe(1);
    expect(textoEm(ts, -3, 5, 0)).toBeNull();
    expect(textoEm(ts, -3, 5, 4)?.id).toBe(1);
  });

  it("nasce até a margem da folha e nunca estreito demais", () => {
    const folha = { x: -400, largura: 800 };
    expect(larguraNova(-300, folha)).toBe(676);
    expect(larguraNova(390, folha)).toBe(LARGURA_MIN);
    expect(larguraNova(900, folha)).toBe(larguraNova(0, undefined));
  });

  it("desfaz e refaz junto com a tinta, sem repetir ids", () => {
    const d = new Documento([], [texto(4)]);
    expect(d.novaId()).toBe(5);
    const mudou: (boolean | undefined)[] = [];
    d.aoMudar((m) => mudou.push(m.textos));
    d.editar([], [], undefined, { antes: [texto(4)], depois: [texto(4, 9), texto(6)] });
    expect([...d.textos.values()].map((t) => [t.id, t.x])).toEqual([
      [4, 9],
      [6, 0],
    ]);
    d.desfazer();
    expect([...d.textos.values()]).toEqual([texto(4)]);
    d.refazer();
    expect(d.textos.size).toBe(2);
    expect(mudou).toEqual([true, true, true]);
  });

  it("o rascunho vai para o disco sem entrar no histórico", () => {
    const d = new Documento([], [texto(1)]);
    d.rascunhar({ ...texto(1), texto: "pela metade" });
    expect(d.textosParaGravar().map((t) => t.texto)).toEqual(["pela metade"]);
    expect(d.textos.get(1)?.texto).toBe("t1");
    expect(d.podeDesfazer).toBe(false);
    d.rascunhar({ ...texto(1), texto: "" });
    expect(d.textosParaGravar()).toEqual([]);
    d.rascunhar(null);
    expect(d.textosParaGravar()).toEqual([texto(1)]);
  });
});
