// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ehMovel, marcarPlataforma, naMovel } from "./movel";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

describe("plataforma", () => {
  it("reconhece o celular pelo userAgent", () => {
    expect(ehMovel(ANDROID)).toBe(true);
    expect(ehMovel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(ehMovel(WINDOWS)).toBe(false);
    // Linux do computador não é Android
    expect(ehMovel(LINUX)).toBe(false);
  });

  it("marca o body e naMovel acompanha", () => {
    expect(marcarPlataforma(document, ANDROID)).toBe(true);
    expect(document.body.classList.contains("movel")).toBe(true);
    expect(naMovel()).toBe(true);
    expect(marcarPlataforma(document, WINDOWS)).toBe(false);
    expect(naMovel()).toBe(false);
  });
});
