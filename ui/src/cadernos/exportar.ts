import { api, type Caderno } from "../api";
import { CADERNO_EXPORTANDO, listenHere } from "../events";
import { t } from "../texto";
import { showToast } from "../toast";
import { nomeDe } from "./nomes";

let emCurso = false;

/** Pergunta onde salvar e exporta. `folha`, a partir de 0: só ela. O disco já deve ter tudo. */
export async function exportar(c: Caderno, formato: "pdf" | "png", folha: number | null = null): Promise<void> {
  // uma por vez: a janela de salvar já está aberta, ou o arquivo está sendo feito
  if (emCurso) return;
  emCurso = true;
  const nome = nomeDe(c) + (folha === null ? "" : ` - ${t("cadernos.folha", { n: folha + 1 })}`);
  let fechar = () => {};
  // só depois de escolhido o destino: antes, quem espera é o app
  let parar = () => {};
  try {
    parar = await listenHere(CADERNO_EXPORTANDO, () => {
      fechar = showToast(t("cadernos.exportando"), "info", 600_000);
    });
    const salvo = await api.cadernoExportar(c.id, formato, folha, nome, t(`cadernos.tipo_${formato}`));
    fechar();
    if (!salvo) return;
    const fora = salvo.fora > 0 ? ` ${t("cadernos.exportadoFora")}` : "";
    showToast(t("cadernos.exportado", { nome: salvo.arquivo }) + fora, "info", fora ? 12_000 : 5000);
  } finally {
    fechar();
    parar();
    emCurso = false;
  }
}
