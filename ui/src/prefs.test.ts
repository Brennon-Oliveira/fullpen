// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { PREFS_PREFIX } from "./app-info";
import { readSetting, readString, writeSetting, writeString } from "./prefs";

describe("prefs", () => {
  beforeEach(() => localStorage.clear());

  it("usa o prefixo do app nas chaves", () => {
    writeString("a", "1");
    expect(localStorage.getItem(`${PREFS_PREFIX}a`)).toBe("1");
  });

  it("devolve o padrão quando não há valor", () => {
    expect(readString("x", "p")).toBe("p");
    expect(readSetting("x", 7)).toBe(7);
  });

  it("guarda e lê valores JSON", () => {
    writeSetting("flag", false);
    writeSetting("lista", [1, 2]);
    expect(readSetting("flag", true)).toBe(false);
    expect(readSetting<number[]>("lista", [])).toEqual([1, 2]);
  });

  it("ignora JSON inválido e tipo diferente do padrão", () => {
    localStorage.setItem(`${PREFS_PREFIX}n`, "{quebrado");
    expect(readSetting("n", 5)).toBe(5);
    writeSetting("n", "texto");
    expect(readSetting("n", 5)).toBe(5);
  });

  it("respeita o validador", () => {
    writeSetting("modo", "x");
    const isModo = (v: unknown): v is "a" | "b" => v === "a" || v === "b";
    expect(readSetting<"a" | "b">("modo", "a", isModo)).toBe("a");
    writeSetting("modo", "b");
    expect(readSetting<"a" | "b">("modo", "a", isModo)).toBe("b");
  });
});
