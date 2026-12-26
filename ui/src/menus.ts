import { CORES_PAPEL, PAPEIS } from "./cadernos/comandos";
import { FERRAMENTAS } from "./cadernos/ferramentas";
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
    items: [
      { command: "caderno.novo" },
      { command: "caderno.importar" },
      { command: "janela.nova" },
      { command: "pasta.nova" },
      "sep",
      { command: "caderno.exportar-pdf" },
      { command: "caderno.exportar-imagem" },
      "sep",
      { command: "caderno.renomear" },
      { command: "aba.mover" },
      { command: "aba.fechar" },
      "sep",
      { command: "sincronizacao.entrar" },
      { command: "sincronizacao.agora" },
      { command: "sincronizacao.sair" },
      "sep",
      { command: "app.exit" },
    ],
  },
  {
    label: () => t("menu.edit.title"),
    items: [
      { command: "folha.desfazer" },
      { command: "folha.refazer" },
      "sep",
      { command: "folha.selecionar-tudo" },
      { command: "folha.duplicar" },
      { command: "folha.converter" },
      { command: "folha.apagar" },
      "sep",
      { command: "caderno.procurar" },
      { command: "folha.achar-proximo" },
      { command: "folha.achar-anterior" },
    ],
  },
  {
    label: () => t("menu.tools.title"),
    items: [
      ...FERRAMENTAS.map((f) => ({ command: `ferramenta.${f}` })),
      "sep",
      { command: "folha.opcoes" },
      { command: "folha.favoritar" },
      { command: "folha.formas" },
      { command: "folha.apaga-inteiro" },
      { command: "folha.dedo" },
      { command: "folha.so-caneta" },
    ],
  },
  {
    label: () => t("menu.view.title"),
    items: [
      { command: "palette.open" },
      { command: "aba.biblioteca" },
      "sep",
      { command: "folha.zoom-mais" },
      { command: "folha.zoom-menos" },
      { command: "folha.zoom-real" },
      { command: "folha.tudo" },
      "sep",
      { command: "folha.lateral" },
      { command: "folha.proxima" },
      { command: "folha.anterior" },
      { command: "folha.acrescentar" },
      { command: "folha.excluir" },
      { label: () => t("menu.view.papel"), items: PAPEIS.map((p) => ({ command: `papel.${p}` })) },
      { label: () => t("menu.view.corPapel"), items: CORES_PAPEL.map((c) => ({ command: `cor-papel.${c}` })) },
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
    items: [
      { command: "app.update" },
      { command: "app.changelog" },
      "sep",
      { command: "app.relatar-bug" },
      { command: "app.sugerir" },
    ],
  },
];
