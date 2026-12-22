import { PREFS_PREFIX } from "./app-info";
import { readString, writeString } from "./prefs";

/**
 * Tema reativo: a preferência (sistema, claro, escuro) é lembrada e tudo reaplica em execução.
 * O resultado vai para `<html data-theme="light|dark">`, que o `style.css` usa para escolher os
 * tokens. Quem desenha por conta própria (canvas, editor) lê `isDark()` e assina `onThemeChange`.
 */
export type ThemePreference = "system" | "light" | "dark";
export const THEME_PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];

const KEY = "theme";
const QUERY = "(prefers-color-scheme: dark)";

type Listener = (dark: boolean, preference: ThemePreference) => void;
const listeners = new Set<Listener>();
let preference: ThemePreference | null = null;
let initial: ThemePreference = "system";
let started = false;

const isPreference = (v: unknown): v is ThemePreference => THEME_PREFERENCES.includes(v as ThemePreference);

function systemDark(): boolean {
  try {
    return window.matchMedia?.(QUERY).matches ?? false;
  } catch {
    return false;
  }
}

export function getThemePreference(): ThemePreference {
  if (preference === null) {
    const saved = readString(KEY, initial);
    preference = isPreference(saved) ? saved : initial;
  }
  return preference;
}

/** O tema que vale agora: o escolhido ou, em "sistema", o do sistema operacional. */
export function isDark(): boolean {
  const p = getThemePreference();
  return p === "dark" || (p === "system" && systemDark());
}

function apply(): void {
  document.documentElement.dataset.theme = isDark() ? "dark" : "light";
}

function emit(): void {
  const dark = isDark();
  const p = getThemePreference();
  for (const fn of [...listeners]) fn(dark, p);
}

/** Escolhe, lembra, aplica e avisa os assinantes. */
export function setThemePreference(p: ThemePreference): void {
  preference = p;
  writeString(KEY, p);
  apply();
  emit();
}

/**
 * Aplica o tema salvo e passa a acompanhar o sistema (só vale em "sistema") e as outras janelas
 * do app (o `localStorage` é compartilhado). Chame uma vez, no começo do boot. Repetir é inofensivo.
 * `initialPreference` vale só na primeira execução, enquanto a pessoa não escolheu nada.
 */
export function initTheme(initialPreference: ThemePreference = "system"): void {
  if (!started) initial = initialPreference;
  apply();
  if (started) return;
  started = true;
  try {
    window.matchMedia?.(QUERY).addEventListener("change", () => {
      if (getThemePreference() !== "system") return;
      apply();
      emit();
    });
  } catch {
    /* sem matchMedia: segue só com a escolha manual */
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== `${PREFS_PREFIX}${KEY}`) return;
    preference = isPreference(e.newValue) ? e.newValue : initial;
    apply();
    emit();
  });
}

/** Avisa quando o tema efetivo ou a preferência mudam. Devolve a função que cancela. */
export function onThemeChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
