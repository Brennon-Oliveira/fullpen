import type { MenuSpec, TopMenu } from "./menubar";
import { t } from "./texto";

/**
 * Comandos que não fazem sentido no celular (ou ainda não funcionam nele) e saem do menu:
 * várias janelas, sair, atualizar (o APK novo vem de fora), zoom da janela, paleta de teclado e
 * o que depende do seletor de arquivos do computador (importar e exportar).
 */
export const FORA_NO_CELULAR: ReadonlySet<string> = new Set([
  "janela.nova",
  "aba.mover",
  "app.exit",
  "app.update",
  "view.zoom-in",
  "view.zoom-out",
  "view.zoom-reset",
  "palette.open",
  "caderno.importar",
  "caderno.exportar-pdf",
  "caderno.exportar-imagem",
]);

/** Tira de uma lista de itens os comandos excluídos, e os submenus que ficarem vazios. */
export function filtrar(specs: MenuSpec[], fora: ReadonlySet<string> = FORA_NO_CELULAR): MenuSpec[] {
  const out: MenuSpec[] = [];
  for (const s of specs) {
    if (s === "sep") out.push(s);
    else if ("items" in s) {
      const items = filtrar(s.items, fora);
      if (items.some((i) => i !== "sep")) out.push({ ...s, items });
    } else if (!fora.has(s.command)) out.push(s);
  }
  return out;
}

/** Os menus do computador viram um botão só, "Menu", cujos itens são os submenus de sempre. */
export function menusMovel(menus: TopMenu[], fora: ReadonlySet<string> = FORA_NO_CELULAR): TopMenu[] {
  return [
    {
      label: () => t("menu.movel"),
      items: menus.map((m) => ({ label: m.label, items: filtrar(m.items, fora) })),
    },
  ];
}
