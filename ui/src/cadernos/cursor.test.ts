import { describe, expect, it } from "vitest";
import { cursorDaPonta } from "./cursor";

const lado = (css: string) => Number(/width="(\d+)"/.exec(decodeURIComponent(css))?.[1]);

describe("cursor da ponta", () => {
  it("acompanha o tamanho, com o ponto ativo no centro, e tem limites", () => {
    for (const diametro of [0.3, 6, 7.4, 34, 5000]) {
      const css = cursorDaPonta({ diametro, cor: "#112233", anel: "#ffffff" });
      const l = lado(css);
      expect(css).toContain(`") ${l / 2} ${l / 2}, crosshair`);
      expect(l % 2).toBe(0);
      expect(l).toBeLessThanOrEqual(128);
      expect(l).toBeGreaterThanOrEqual(10);
    }
    expect(lado(cursorDaPonta({ diametro: 34, cor: "#1", anel: "#2" }))).toBeGreaterThan(
      lado(cursorDaPonta({ diametro: 6, cor: "#1", anel: "#2" })),
    );
  });
});
