import { describe, expect, it } from "vitest";
import { formatShortcut, type KeyLike, matchesShortcut, normalizeShortcut, parseShortcut } from "./shortcut";

const ev = (o: Partial<KeyLike>): KeyLike => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...o,
});

describe("parseShortcut", () => {
  it("Mod vira Ctrl fora do macOS e Cmd no macOS", () => {
    expect(parseShortcut("Mod+K", false)).toMatchObject({ ctrl: true, meta: false, key: "K" });
    expect(parseShortcut("Mod+K", true)).toMatchObject({ ctrl: false, meta: true, key: "K" });
  });
  it("aceita maiúsculas e minúsculas e teclas nomeadas", () => {
    expect(parseShortcut("ctrl+shift+f5", false)).toMatchObject({ ctrl: true, shift: true, key: "F5" });
    expect(parseShortcut("Mod+backslash", false).key).toBe("Backslash");
  });
  it("rejeita atalho mal formado", () => {
    expect(() => parseShortcut("Mod+", false)).toThrow();
    expect(() => parseShortcut("Ctrl+Shift", false)).toThrow();
    expect(() => parseShortcut("Ctrl+A+B", false)).toThrow();
    expect(() => parseShortcut("Ctrl+Banana", false)).toThrow();
  });
});

describe("formatShortcut e normalizeShortcut", () => {
  it("mostra o texto para o usuário", () => {
    expect(formatShortcut("Mod+Shift+p", false)).toBe("Ctrl+Shift+P");
    expect(formatShortcut("Mod+Shift+p", true)).toBe("Cmd+Shift+P");
    expect(formatShortcut("Mod+Plus", false)).toBe("Ctrl++");
    expect(formatShortcut("Escape", false)).toBe("Esc");
  });
  it("normaliza a ordem dos modificadores", () => {
    expect(normalizeShortcut("shift+ctrl+K", false)).toBe(normalizeShortcut("Ctrl+Shift+k", false));
    expect(normalizeShortcut("Mod+K", false)).not.toBe(normalizeShortcut("Mod+Shift+K", false));
  });
});

describe("matchesShortcut", () => {
  it("exige modificadores exatos", () => {
    const s = ev({ key: "s", code: "KeyS", ctrlKey: true });
    expect(matchesShortcut(s, "Mod+S", false)).toBe(true);
    expect(matchesShortcut(s, "Mod+Shift+S", false)).toBe(false);
    expect(matchesShortcut({ ...s, shiftKey: true }, "Mod+S", false)).toBe(false);
    expect(matchesShortcut({ ...s, altKey: true }, "Mod+S", false)).toBe(false);
  });
  it("letra vale pela tecla digitada, não pela posição", () => {
    // AZERTY: a tecla física KeyW produz "z"
    const e = ev({ key: "z", code: "KeyW", ctrlKey: true });
    expect(matchesShortcut(e, "Mod+Z", false)).toBe(true);
    expect(matchesShortcut(e, "Mod+W", false)).toBe(false);
  });
  it("sem letra latina (layout não latino) cai na posição física", () => {
    expect(matchesShortcut(ev({ key: "ы", code: "KeyS", ctrlKey: true }), "Mod+S", false)).toBe(true);
  });
  it("dígitos pela posição, inclusive o teclado numérico", () => {
    expect(matchesShortcut(ev({ key: "0", code: "Digit0", ctrlKey: true }), "Mod+0", false)).toBe(true);
    expect(matchesShortcut(ev({ key: "0", code: "Numpad0", ctrlKey: true }), "Mod+0", false)).toBe(true);
  });
  it("Plus aceita = e + (com ou sem Shift) e o teclado numérico", () => {
    expect(matchesShortcut(ev({ key: "=", code: "Equal", ctrlKey: true }), "Mod+Plus", false)).toBe(true);
    expect(matchesShortcut(ev({ key: "+", code: "Equal", ctrlKey: true, shiftKey: true }), "Mod+Plus", false)).toBe(
      true,
    );
    expect(matchesShortcut(ev({ key: "+", code: "NumpadAdd", ctrlKey: true }), "Mod+Plus", false)).toBe(true);
  });
  it("Minus e Backslash", () => {
    expect(matchesShortcut(ev({ key: "-", code: "Minus", ctrlKey: true }), "Mod+Minus", false)).toBe(true);
    expect(
      matchesShortcut(ev({ key: "|", code: "Backslash", ctrlKey: true, shiftKey: true }), "Mod+Shift+Backslash", false),
    ).toBe(true);
  });
  it("teclas de função", () => {
    expect(matchesShortcut(ev({ key: "F5", code: "F5" }), "F5", false)).toBe(true);
    expect(matchesShortcut(ev({ key: "F5", code: "F5", ctrlKey: true }), "F5", false)).toBe(false);
  });
});
