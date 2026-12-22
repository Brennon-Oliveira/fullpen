import { abrirDialogo } from "../dialogo";
import { t } from "../texto";
import { showToast } from "../toast";

/** O texto lido da seleção, para conferir, corrigir e copiar. */
export function mostrarTexto(texto: string): void {
  const dica = document.createElement("p");
  dica.className = "muted";
  dica.textContent = t("cadernos.converterDica");
  const campo = document.createElement("textarea");
  campo.className = "texto-lido";
  campo.value = texto;
  campo.rows = Math.min(16, Math.max(4, texto.split("\n").length + 1));
  campo.setAttribute("aria-label", t("cadernos.converter"));
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(campo.value);
      d.fechar();
      showToast(t("cadernos.copiado"));
    } catch {
      showToast(t("cadernos.naoCopiou"), "error");
    }
  };
  const d = abrirDialogo(
    t("cadernos.converter"),
    [dica, campo],
    [
      { texto: t("cadernos.cancelar") },
      {
        texto: t("cadernos.copiar"),
        principal: true,
        aoClicar: () => {
          void copiar();
          return false; // só fecha se copiar
        },
      },
    ],
  );
  d.el.classList.add("converter");
  campo.focus();
  campo.setSelectionRange(0, 0);
}
