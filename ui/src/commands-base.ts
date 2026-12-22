import { getCurrentWindow } from "@tauri-apps/api/window";
import { defineCommand } from "./commands";
import { openPalette, type PaletteTexts } from "./palette";
import { t } from "./texto";
import { getThemePreference, setThemePreference, THEME_PREFERENCES } from "./theme";
import { zoomIn, zoomOut, zoomReset } from "./zoom";

/** Textos da paleta vindos do idioma atual (a paleta traz padrões em português). */
export function paletteTexts(): PaletteTexts {
  return {
    placeholderItems: t("palette.placeholderItems"),
    placeholderCommands: t("palette.placeholderCommands"),
    placeholderLine: t("palette.placeholderLine"),
    placeholderSymbols: t("palette.placeholderSymbols"),
    nothingFound: t("palette.nothingFound"),
    nothingYet: t("palette.nothingYet"),
    searching: t("palette.searching"),
    noSymbols: t("palette.noSymbols"),
    noSymbolsHere: t("palette.noSymbolsHere"),
    noLines: t("palette.noLines"),
    lineHint: (total) => t("palette.lineHint", { total }),
    lineGo: (line, col) => (col ? t("palette.lineGoCol", { line, col }) : t("palette.lineGo", { line })),
    lineBeyond: (total) => t("palette.lineBeyond", { total }),
  };
}

/**
 * Comandos que todo app tem. Os do app e dos módulos entram no mesmo registro, cada um no seu
 * arquivo, chamados por `boot.ts`. Rótulo é função (`() => t(...)`) para acompanhar o idioma;
 * atalho é só o texto de `shortcut.ts`: menus e teclado leem daqui.
 */
export function registerBaseCommands(): void {
  defineCommand({
    id: "palette.open",
    label: () => t("commands.palette"),
    shortcut: "Mod+Shift+P",
    run: () => openPalette({ texts: paletteTexts() }),
  });

  defineCommand({ id: "view.zoom-in", label: () => t("commands.zoomIn"), shortcut: "Mod+Plus", run: zoomIn });
  defineCommand({ id: "view.zoom-out", label: () => t("commands.zoomOut"), shortcut: "Mod+Minus", run: zoomOut });
  defineCommand({ id: "view.zoom-reset", label: () => t("commands.zoomReset"), shortcut: "Mod+0", run: zoomReset });

  for (const p of THEME_PREFERENCES) {
    defineCommand({
      id: `view.theme.${p}`,
      label: () => t(`commands.theme.${p}`),
      checked: () => getThemePreference() === p,
      run: () => setThemePreference(p),
    });
  }

  // exige core:window:allow-close em capabilities/default.json
  defineCommand({ id: "app.exit", label: () => t("commands.exit"), run: () => getCurrentWindow().close() });
}
