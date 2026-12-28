import { describe, expect, it } from "vitest";
import { hsvParaRgb, lerHex, paraHex, rgbParaHsv } from "./cor-hsv";

describe("cor-hsv", () => {
  it("converte as primárias", () => {
    expect(rgbParaHsv(0xff0000)).toEqual({ h: 0, s: 1, v: 1 });
    expect(rgbParaHsv(0x00ff00).h).toBe(120);
    expect(rgbParaHsv(0x0000ff).h).toBe(240);
    expect(rgbParaHsv(0x000000)).toEqual({ h: 0, s: 0, v: 0 });
  });
  it("vai e volta sem perder a cor", () => {
    for (const c of [0x123456, 0xe03131, 0x1c7ed6, 0xffffff, 0x808080, 0xfab005])
      expect(hsvParaRgb(rgbParaHsv(c))).toBe(c);
  });
  it("lê hex curto e longo, recusa lixo", () => {
    expect(lerHex("#abc")).toBe(0xaabbcc);
    expect(lerHex(" 1C7ED6 ")).toBe(0x1c7ed6);
    expect(lerHex("#12345")).toBeNull();
    expect(lerHex("zzz")).toBeNull();
    expect(paraHex(0x0000ff)).toBe("#0000ff");
  });
});
