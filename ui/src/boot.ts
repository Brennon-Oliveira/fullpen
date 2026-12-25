import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
import { APP_NAME } from "./app-info";
import { iniciarAtualizacao, ligarAvisoAtualizacao, registerAtualizacaoCommands } from "./atualizacao";
import { registerCadernosCommands } from "./cadernos/comandos";
import { montarTela, telaAtual } from "./cadernos/tela";
import { setCommandErrorHandler } from "./commands";
import { registerBaseCommands } from "./commands-base";
import { markDevBuild } from "./dev-mark";
import { botaoFeedback, registerFeedbackCommands } from "./feedback";
import { installKeyboard } from "./keyboard";
import { mountMenuBar } from "./menubar";
import { topMenus } from "./menus";
import { ligarSincronizacao, registerSincronizacaoCommands } from "./sincronizacao";
import { mountStatusBar } from "./statusbar";
import { errorMessage, t } from "./texto";
import { initTheme } from "./theme";
import { showToast } from "./toast";
import { currentZoom, installZoomWheel, loadZoom, onZoomChange, zoomIn, zoomOut, zoomReset } from "./zoom";

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Falta o elemento #${id} no index.html`);
  return el;
}

/**
 * Sobe a interface em passos curtos e nomeados, na ordem que importa: tema primeiro (evita o
 * "flash" claro), depois idioma, comandos, e só então o que lê o registro (menus, teclado).
 * Cada passo de funcionalidade ou módulo entra como mais uma linha, sem tocar nos outros.
 */
export async function boot(): Promise<void> {
  initTheme(); // tema inicial diferente de "sistema": initTheme("light") ou initTheme("dark")
  document.title = APP_NAME;
  // sem esperar: a marca de desenvolvimento não atrasa a abertura
  void api
    .isDevBuild()
    .then((dev) => {
      if (dev) markDevBuild();
    })
    .catch(() => {});

  registerBaseCommands();
  registerAtualizacaoCommands();
  registerFeedbackCommands();
  registerSincronizacaoCommands();
  registerCadernosCommands(telaAtual);
  setCommandErrorHandler((_id, err) => showToast(errorMessage(err), "error"));

  const menubar = mountMenuBar(byId("menubar"), topMenus, botaoFeedback);
  ligarAvisoAtualizacao(menubar.setUpdate);

  const status = mountStatusBar(byId("status"));
  const renderZoom = () => {
    status.set({ id: "zoom-out", text: "−", title: t("status.zoomOut"), align: "end", onClick: zoomOut });
    status.set({
      id: "zoom",
      text: `${currentZoom()}%`,
      title: t("status.zoomReset"),
      align: "end",
      onClick: zoomReset,
    });
    status.set({ id: "zoom-in", text: "+", title: t("status.zoomIn"), align: "end", onClick: zoomIn });
  };
  loadZoom();
  renderZoom();
  onZoomChange(renderZoom);

  installKeyboard();

  if (getCurrentWindow().label !== "main") document.body.classList.add("floating");

  await montarTela(byId("app"));
  installZoomWheel(); // depois da tela: sobre a folha, Ctrl + roda é zoom da folha e não chega aqui

  // a reserva (`spare-*`) se mostra só quando recebe um item; a que já teve itens guarda o rótulo e
  // volta com eles na sessão seguinte
  if (!getCurrentWindow().label.startsWith("spare-") || telaAtual()?.temAbas) await api.windowReady();
  if (getCurrentWindow().label === "main") {
    setTimeout(() => void api.prewarm().catch(() => {}), 1500);
    iniciarAtualizacao();
    void ligarSincronizacao(menubar.setSync, () => void telaAtual()?.aposSincronizar()).catch(() => {});
  }
}
