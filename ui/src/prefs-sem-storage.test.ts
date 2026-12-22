import { afterEach, describe, expect, it, vi } from "vitest";
import { readSetting, readString, writeSetting, writeString } from "./prefs";

/** Ambiente node, com um `localStorage` que sempre lança: o app precisa continuar funcionando. */
describe("prefs sem storage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lê o padrão e não lança ao escrever", () => {
    const quebrado = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    };
    vi.stubGlobal("localStorage", quebrado);
    expect(readString("x", "p")).toBe("p");
    expect(readSetting("x", 3)).toBe(3);
    expect(() => writeString("x", "1")).not.toThrow();
    expect(() => writeSetting("x", 1)).not.toThrow();
  });
});
