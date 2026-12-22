import { beforeEach, describe, expect, it, vi } from "vitest";

const webviewZoom = vi.hoisted(() => vi.fn((_factor: number) => Promise.resolve()));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: webviewZoom }) }));

import { PREFS_PREFIX } from "./app-info";
import {
  clampZoom,
  currentZoom,
  loadZoom,
  onZoomChange,
  setZoom,
  stepZoom,
  wheelZoom,
  zoomIn,
  zoomOut,
  zoomReset,
} from "./zoom";

/** localStorage mínimo em memória (este arquivo roda no ambiente node). */
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});

describe("zoom puro", () => {
  it("limita entre 25% e 500%", () => {
    expect(clampZoom(1)).toBe(25);
    expect(clampZoom(9999)).toBe(500);
    expect(clampZoom(Number.NaN)).toBe(100);
  });
  it("a roda anda 5% por clique, e fração no touchpad", () => {
    expect(wheelZoom(100, -100)).toBe(105);
    expect(wheelZoom(100, 100)).toBe(95);
    expect(wheelZoom(100, -20)).toBe(101);
  });
  it("o teclado cai em múltiplos de 10", () => {
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(95, 1)).toBe(100);
    expect(stepZoom(95, -1)).toBe(90);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(500, 1)).toBe(500);
  });
});

describe("zoom com estado", () => {
  beforeEach(() => {
    store.clear();
    webviewZoom.mockClear();
    setZoom(100);
    webviewZoom.mockClear();
  });

  it("setZoom aplica à janela, lembra e avisa", () => {
    const seen: number[] = [];
    const off = onZoomChange((z) => seen.push(z));
    setZoom(150);
    expect(currentZoom()).toBe(150);
    expect(webviewZoom).toHaveBeenCalledWith(1.5);
    expect(store.get(`${PREFS_PREFIX}zoom`)).toBe("150");
    expect(seen).toEqual([150]);
    off();
    setZoom(120);
    expect(seen).toEqual([150]);
  });

  it("zoomIn, zoomOut e zoomReset", () => {
    zoomIn();
    expect(currentZoom()).toBe(110);
    zoomOut();
    zoomOut();
    expect(currentZoom()).toBe(90);
    zoomReset();
    expect(currentZoom()).toBe(100);
  });

  it("loadZoom lê o lembrado e só toca na janela se não for 100", () => {
    store.set(`${PREFS_PREFIX}zoom`, "100");
    expect(loadZoom()).toBe(100);
    expect(webviewZoom).not.toHaveBeenCalled();
    store.set(`${PREFS_PREFIX}zoom`, "175");
    expect(loadZoom()).toBe(175);
    expect(webviewZoom).toHaveBeenCalledWith(1.75);
    store.set(`${PREFS_PREFIX}zoom`, "lixo");
    expect(loadZoom()).toBe(100);
  });
});
