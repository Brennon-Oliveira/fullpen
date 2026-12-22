import type { TopMenu } from "./menubar";
import { t } from "./texto";
import { THEME_PREFERENCES } from "./theme";

/**
 * A barra de menus como dado: só ids de comando, separadores e submenus. Rótulo, atalho,
 * "marcado" e "desabilitado" vêm do registro (`commands-base.ts` e dos módulos). Para um item
 * novo: defina o comando, depois cite o id aqui. Nunca escreva o atalho no menu.
 */
export const topMenus: TopMenu[] = [
  {
    label: () => t("menu.file.title"),
    // a primeira funcionalidade e os módulos acrescentam os seus itens aqui, antes do "Sair"
    items: [{ command: "app.exit" }],
  },
  {
    label: () => t("menu.view.title"),
    items: [
      { command: "palette.open" },
      "sep",
      { command: "view.zoom-in" },
      { command: "view.zoom-out" },
      { command: "view.zoom-reset" },
      "sep",
      { label: () => t("menu.view.theme"), items: THEME_PREFERENCES.map((p) => ({ command: `view.theme.${p}` })) },
    ],
  },
  {
    label: () => t("menu.help.title"),
    items: [{ command: "app.update" }, { command: "app.changelog" }],
  },
];
