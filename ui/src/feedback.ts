import { api } from "./api";
import { APP_SIGLA } from "./app-info";
import { defineCommand } from "./commands";
import { showMenu } from "./popup";
import { t } from "./texto";
import { showToast } from "./toast";

/**
 * O formulário público de bugs e sugestões (respostas vão para uma planilha do Drive). Os campos
 * são preenchidos pelo link; os `entry.*` vêm de "Obter link pré-preenchido" do próprio formulário.
 * Se algum valor ficar vazio, o botão avisa em vez de abrir um link quebrado.
 */
const FORM: string =
  "https://docs.google.com/forms/d/e/1FAIpQLSfhRCMr75R-CggX1ZeMhKIpcf3_N_agBwhAqylk-4j0vp_sNQ/viewform";
const FIELD_TYPE: string = "entry.1038613989"; // "Tipo"
const FIELD_VERSION: string = "entry.50479888"; // "Versão ou dispositivo"

/** O texto tem de ser igual ao da opção no formulário, senão ela não vem marcada. */
export type FeedbackType = "Bug" | "Sugestão de recurso";

export function feedbackConfigurado(): boolean {
  return FORM !== "" && FIELD_TYPE !== "" && FIELD_VERSION !== "";
}

/** Só a versão e o `userAgent` vão no link: nada do conteúdo dos cadernos. */
export function feedbackUrl(type: FeedbackType, version: string, userAgent: string): string {
  const app = version ? `${APP_SIGLA} ${version}` : APP_SIGLA;
  const params = new URLSearchParams({ usp: "pp_url", [FIELD_TYPE]: type, [FIELD_VERSION]: `${app} · ${userAgent}` });
  return `${FORM}?${params}`;
}

async function abrirFeedback(type: FeedbackType): Promise<void> {
  if (!feedbackConfigurado()) {
    showToast(t("feedback.indisponivel"), "error");
    return;
  }
  const version = await api.appVersion().catch(() => "");
  await api.openUrl(feedbackUrl(type, version, navigator.userAgent));
}

export function registerFeedbackCommands(): void {
  defineCommand({
    id: "app.relatar-bug",
    label: () => t("commands.relatarBug"),
    run: () => abrirFeedback("Bug"),
  });
  defineCommand({
    id: "app.sugerir",
    label: () => t("commands.sugerir"),
    run: () => abrirFeedback("Sugestão de recurso"),
  });
}

/** O botão fixo da barra: abre um menu pequeno com os dois comandos. */
export const botaoFeedback = {
  texto: () => t("feedback.botao"),
  dica: () => t("feedback.dica"),
  aoClicar: (botao: HTMLElement) =>
    showMenu(botao, [
      { label: t("commands.relatarBug"), action: () => void abrirFeedback("Bug") },
      { label: t("commands.sugerir"), action: () => void abrirFeedback("Sugestão de recurso") },
    ]),
};
