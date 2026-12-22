// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PREFS_PREFIX } from "./app-info";

/** `matchMedia` falso: `set` troca o valor e dispara os ouvintes, como o sistema operacional faria. */
function fakeMedia(initial: boolean) {
  let matches = initial;
  const fns = new Set<() => void>();
  const mql = {
    get matches() {
      return matches;
    },
    addEventListener: (_: string, fn: () => void) => void fns.add(fn),
    removeEventListener: (_: string, fn: () => void) => void fns.delete(fn),
  };
  return {
    mql: mql as unknown as MediaQueryList,
    set(v: boolean) {
      matches = v;
      for (const fn of fns) fn();
    },
  };
}

async function load(systemIsDark: boolean) {
  vi.resetModules();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  const media = fakeMedia(systemIsDark);
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: () => media.mql });
  const theme = await import("./theme");
  return { theme, media };
}

describe("theme", () => {
  beforeEach(() => vi.resetModules());

  it("começa em sistema e segue o sistema operacional", async () => {
    const { theme } = await load(true);
    expect(theme.getThemePreference()).toBe("system");
    theme.initTheme();
    expect(theme.isDark()).toBe(true);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("reage à troca do sistema em tempo de execução, só no modo sistema", async () => {
    const { theme, media } = await load(false);
    theme.initTheme();
    const seen: boolean[] = [];
    theme.onThemeChange((dark) => seen.push(dark));
    media.set(true);
    expect(seen).toEqual([true]);
    expect(document.documentElement.dataset.theme).toBe("dark");

    theme.setThemePreference("light");
    seen.length = 0;
    media.set(false);
    media.set(true);
    expect(seen).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("a escolha manual vale, é lembrada e avisa os assinantes", async () => {
    const { theme } = await load(false);
    theme.initTheme();
    const calls: [boolean, string][] = [];
    const off = theme.onThemeChange((dark, p) => calls.push([dark, p]));
    theme.setThemePreference("dark");
    expect(theme.isDark()).toBe(true);
    expect(localStorage.getItem(`${PREFS_PREFIX}theme`)).toBe("dark");
    expect(calls).toEqual([[true, "dark"]]);
    off();
    theme.setThemePreference("light");
    expect(calls).toHaveLength(1);
  });

  it("lê a escolha salva e ignora valor inválido", async () => {
    const first = await load(false);
    localStorage.setItem(`${PREFS_PREFIX}theme`, "dark");
    vi.resetModules();
    const again = await import("./theme");
    expect(again.getThemePreference()).toBe("dark");
    void first;

    vi.resetModules();
    localStorage.setItem(`${PREFS_PREFIX}theme`, "roxo");
    const bad = await import("./theme");
    expect(bad.getThemePreference()).toBe("system");
  });

  it("o tema inicial vale só enquanto não houve escolha", async () => {
    const { theme } = await load(false);
    theme.initTheme("dark");
    expect(theme.getThemePreference()).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(`${PREFS_PREFIX}theme`)).toBeNull();

    localStorage.setItem(`${PREFS_PREFIX}theme`, "light");
    vi.resetModules();
    const again = await import("./theme");
    again.initTheme("dark");
    expect(again.getThemePreference()).toBe("light");
  });

  it("acompanha a mudança feita em outra janela", async () => {
    const { theme } = await load(false);
    theme.initTheme();
    const seen: string[] = [];
    theme.onThemeChange((_, p) => seen.push(p));
    window.dispatchEvent(new StorageEvent("storage", { key: `${PREFS_PREFIX}theme`, newValue: "dark" }));
    expect(theme.getThemePreference()).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(seen).toEqual(["dark"]);
  });
});
