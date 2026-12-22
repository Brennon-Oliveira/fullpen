import { describe, expect, it } from "vitest";
import { fuzzyScore, parseQuery, pushRecent, rank } from "./palettecore";

describe("parseQuery", () => {
  it("reconhece os prefixos", () => {
    expect(parseQuery(">forma")).toEqual({ mode: "commands", text: "forma" });
    expect(parseQuery("@ intro")).toEqual({ mode: "symbols", text: "intro" });
    expect(parseQuery(":")).toEqual({ mode: "line", text: "", line: undefined, col: undefined });
    expect(parseQuery(":42")).toMatchObject({ mode: "line", line: 42 });
    expect(parseQuery(":42:7")).toMatchObject({ mode: "line", line: 42, col: 7 });
  });
  it("sem prefixo vale o modo padrão", () => {
    expect(parseQuery(" abc ")).toEqual({ mode: "items", text: "abc" });
    expect(parseQuery("abc", "commands")).toEqual({ mode: "commands", text: "abc" });
  });
});

describe("fuzzy", () => {
  it("ignora acento e maiúscula e exige a ordem", () => {
    expect(fuzzyScore("ação", "Acao.md")).not.toBeNull();
    expect(fuzzyScore("ba", "ab")).toBeNull();
  });
  it("prefere começo de palavra e trechos inteiros", () => {
    const a = fuzzyScore("nota", "nota-versao.md");
    const b = fuzzyScore("nota", "nuvem ou tarde.md");
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a as number).toBeGreaterThan(b as number);
  });
  it("rank ordena e filtra, e sem texto mantém a ordem", () => {
    const items = ["zeta.md", "readme.md", "notes/README.md"];
    expect(rank(items, "", (x) => [x])).toEqual(items);
    expect(rank(items, "read", (x) => [x])[0]).toBe("readme.md");
    expect(rank(items, "xyz", (x) => [x])).toEqual([]);
  });
});

describe("pushRecent", () => {
  it("põe no começo, sem repetir, e limita", () => {
    expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(pushRecent(["C:\\x"], "c:/X")).toEqual(["c:/X"]);
    expect(pushRecent(["a", "b"], "c", 2)).toEqual(["c", "a"]);
  });
});
