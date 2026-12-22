import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "../api";
import { abrirDialogo } from "../dialogo";
import { listenHere } from "../events";
import { gravarTudo } from "../gravacoes";
import { errorMessage, t } from "../texto";

/** A principal pede às flutuantes que gravem e fechem, porque o app vai terminar. */
const EVENTO_SAIR = "app-saindo";
const ESPERA_MS = 5000;

/**
 * Fechar uma janela só depois de a escrita estar no disco.
 *
 * Fechar a principal encerra o app: as flutuantes gravam e fecham antes, e voltam no lugar na próxima
 * abertura. Fechar só uma flutuante fecha as abas dela (`aoFecharFlutuante`).
 */
export async function instalarEncerramento(aoFecharFlutuante: () => Promise<void>): Promise<void> {
  const janela = getCurrentWindow();
  const principal = janela.label === "main";

  async function gravarOuPerguntar(): Promise<boolean> {
    try {
      await gravarTudo();
      return true;
    } catch (err) {
      return new Promise((resolve) => {
        const p = document.createElement("p");
        p.textContent = t("cadernos.fecharSemGravarTexto", { motivo: errorMessage(err) });
        const d = abrirDialogo(
          t("cadernos.fecharSemGravar"),
          [p],
          [
            { texto: t("cadernos.fecharAssim"), aoClicar: () => resolve(true) },
            { texto: t("cadernos.voltar"), principal: true },
          ],
        );
        d.el.addEventListener("close", () => resolve(false));
      });
    }
  }

  /** Falso se alguma flutuante não fechou (ficou com a pergunta de gravação na tela). */
  async function fecharFlutuantes(): Promise<boolean> {
    const fim = Date.now() + ESPERA_MS;
    const outras = async () => (await api.listWindows()).filter((w) => w.label !== janela.label);
    for (const w of await outras()) await emitTo(w.label, EVENTO_SAIR);
    while ((await outras()).length > 0) {
      if (Date.now() > fim) return false;
      await new Promise((r) => setTimeout(r, 40));
    }
    return true;
  }

  await janela.onCloseRequested(async (e) => {
    e.preventDefault();
    if (!(await gravarOuPerguntar())) return;
    if (principal) {
      if (!(await fecharFlutuantes())) return;
    } else await aoFecharFlutuante();
    await janela.destroy();
  });
  await listenHere(EVENTO_SAIR, async () => {
    if (await gravarOuPerguntar()) await janela.destroy();
  });
}
