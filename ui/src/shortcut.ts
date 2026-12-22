/**
 * Atalhos como texto: "Mod+Shift+P", "F5", "Mod+Plus", "Alt+Enter". `Mod` é Ctrl no Windows e no
 * Linux e Cmd no macOS. Sinais e pontuação têm nome (`Plus`, `Minus`, `Backslash`...) porque o
 * `+` separa as partes. Módulo puro: não conhece o registro de comandos nem o DOM.
 */

export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export interface ParsedShortcut {
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  /** Letra maiúscula, dígito, `F1`..`F24` ou um nome da tabela `NAMED`. */
  key: string;
}

interface KeyDef {
  label: string;
  codes: string[];
  keys: string[];
  /** O Shift não conta (ex.: `+` precisa de Shift em teclado US, `=` não). */
  anyShift?: boolean;
}

const NAMED: Record<string, KeyDef> = {
  Enter: { label: "Enter", codes: ["Enter", "NumpadEnter"], keys: ["Enter"] },
  Escape: { label: "Esc", codes: ["Escape"], keys: ["Escape"] },
  Tab: { label: "Tab", codes: ["Tab"], keys: ["Tab"] },
  Space: { label: "Space", codes: ["Space"], keys: [" "] },
  Backspace: { label: "Backspace", codes: ["Backspace"], keys: ["Backspace"] },
  Delete: { label: "Delete", codes: ["Delete"], keys: ["Delete"] },
  Insert: { label: "Insert", codes: ["Insert"], keys: ["Insert"] },
  Home: { label: "Home", codes: ["Home"], keys: ["Home"] },
  End: { label: "End", codes: ["End"], keys: ["End"] },
  PageUp: { label: "PageUp", codes: ["PageUp"], keys: ["PageUp"] },
  PageDown: { label: "PageDown", codes: ["PageDown"], keys: ["PageDown"] },
  ArrowUp: { label: "Up", codes: ["ArrowUp"], keys: ["ArrowUp"] },
  ArrowDown: { label: "Down", codes: ["ArrowDown"], keys: ["ArrowDown"] },
  ArrowLeft: { label: "Left", codes: ["ArrowLeft"], keys: ["ArrowLeft"] },
  ArrowRight: { label: "Right", codes: ["ArrowRight"], keys: ["ArrowRight"] },
  Plus: { label: "+", codes: ["Equal", "NumpadAdd"], keys: ["+", "="], anyShift: true },
  Minus: { label: "-", codes: ["Minus", "NumpadSubtract"], keys: ["-"] },
  Backslash: { label: "\\", codes: ["Backslash", "IntlBackslash"], keys: ["\\"] },
  Slash: { label: "/", codes: ["Slash"], keys: ["/"] },
  Comma: { label: ",", codes: ["Comma"], keys: [","] },
  Period: { label: ".", codes: ["Period"], keys: ["."] },
  Semicolon: { label: ";", codes: ["Semicolon"], keys: [";"] },
  Quote: { label: "'", codes: ["Quote"], keys: ["'"] },
  Backquote: { label: "`", codes: ["Backquote"], keys: ["`"] },
  BracketLeft: { label: "[", codes: ["BracketLeft"], keys: ["["] },
  BracketRight: { label: "]", codes: ["BracketRight"], keys: ["]"] },
};
const NAMED_BY_LOWER = new Map(Object.keys(NAMED).map((k) => [k.toLowerCase(), k]));

export function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent ?? "");
}

function canonicalKey(token: string, spec: string): string {
  if (/^[A-Za-z]$/.test(token)) return token.toUpperCase();
  if (/^[0-9]$/.test(token)) return token;
  if (/^f([1-9]|1\d|2[0-4])$/i.test(token)) return token.toUpperCase();
  const named = NAMED_BY_LOWER.get(token.toLowerCase());
  if (named) return named;
  throw new Error(`Atalho inválido "${spec}": tecla "${token}" desconhecida`);
}

const cache = new Map<string, ParsedShortcut>();

/** Lê o texto do atalho. Lança se estiver mal formado (o registro valida na hora de definir o comando). */
export function parseShortcut(spec: string, mac: boolean = isMac()): ParsedShortcut {
  const cacheKey = `${mac ? "m" : "w"}|${spec}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const parsed: ParsedShortcut = { ctrl: false, meta: false, alt: false, shift: false, key: "" };
  for (const raw of spec.split("+")) {
    const token = raw.trim();
    const lower = token.toLowerCase();
    if (lower === "mod") parsed[mac ? "meta" : "ctrl"] = true;
    else if (lower === "ctrl" || lower === "control") parsed.ctrl = true;
    else if (lower === "cmd" || lower === "meta") parsed.meta = true;
    else if (lower === "alt" || lower === "option") parsed.alt = true;
    else if (lower === "shift") parsed.shift = true;
    else if (parsed.key !== "") throw new Error(`Atalho inválido "${spec}": mais de uma tecla`);
    else parsed.key = token === "" ? "" : canonicalKey(token, spec);
  }
  if (parsed.key === "") throw new Error(`Atalho inválido "${spec}": falta a tecla`);
  cache.set(cacheKey, parsed);
  return parsed;
}

/** Forma única para comparar: modificadores em ordem fixa, tecla canônica. */
export function normalizeShortcut(spec: string, mac: boolean = isMac()): string {
  const p = parseShortcut(spec, mac);
  return [p.ctrl && "Ctrl", p.meta && "Cmd", p.alt && "Alt", p.shift && "Shift", p.key].filter(Boolean).join("+");
}

/** Texto para mostrar ao usuário (menu, paleta, dica). `Mod` vira Ctrl ou Cmd. */
export function formatShortcut(spec: string, mac: boolean = isMac()): string {
  const p = parseShortcut(spec, mac);
  const key = NAMED[p.key]?.label ?? p.key;
  return [p.ctrl && "Ctrl", p.meta && "Cmd", p.alt && "Alt", p.shift && "Shift", key].filter(Boolean).join("+");
}

function keyMatches(p: ParsedShortcut, e: KeyLike): boolean {
  if (/^[A-Z]$/.test(p.key)) {
    // letra latina digitada: vale a tecla (layouts como AZERTY); senão, a posição física
    if (/^[A-Za-z]$/.test(e.key)) return e.key.toUpperCase() === p.key;
    return e.code === `Key${p.key}`;
  }
  if (/^[0-9]$/.test(p.key)) return e.code === `Digit${p.key}` || e.code === `Numpad${p.key}`;
  const def = NAMED[p.key];
  if (def) return def.codes.includes(e.code) || def.keys.includes(e.key);
  return e.key === p.key || e.code === p.key; // F1..F24
}

/** O evento de teclado é este atalho? Modificadores batem exatamente (Ctrl+S não casa com Ctrl+Shift+S). */
export function matchesShortcut(e: KeyLike, spec: string, mac: boolean = isMac()): boolean {
  const p = parseShortcut(spec, mac);
  if (e.ctrlKey !== p.ctrl || e.metaKey !== p.meta || e.altKey !== p.alt) return false;
  if (!NAMED[p.key]?.anyShift && e.shiftKey !== p.shift) return false;
  return keyMatches(p, e);
}
