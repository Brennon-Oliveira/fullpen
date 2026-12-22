import { abrirDialogo } from "../dialogo";
import { t } from "../texto";

/** Diálogo com um campo de nome. Enter salva. Em branco, só salva se houver `vazio` (o texto de fundo). */
export function pedirNome(
  titulo: string,
  { valor = "", vazio, max }: { valor?: string; vazio?: string; max: number },
  salvar: (nome: string) => void,
): void {
  const campo = document.createElement("label");
  campo.className = "field";
  const input = document.createElement("input");
  input.value = valor;
  input.maxLength = max;
  input.placeholder = vazio ?? "";
  campo.append(t("cadernos.nome"), input);
  const tentar = () => {
    const nome = input.value.trim();
    if (!nome && vazio === undefined) {
      input.focus();
      return false;
    }
    salvar(nome);
    return true;
  };
  const d = abrirDialogo(
    titulo,
    [campo],
    [{ texto: t("cadernos.cancelar") }, { texto: t("cadernos.salvar"), principal: true, aoClicar: tentar }],
  );
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    if (tentar()) d.fechar();
  });
  input.focus();
  input.select();
}
