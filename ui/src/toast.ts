export type ToastKind = "info" | "error";

const DEFAULT_MS = { info: 4000, error: 8000 } as const;

/**
 * Aviso curto no canto da janela (falha de comando, confirmação). Sem dependência de dialog do
 * Tauri. `role="alert"` para leitor de tela; some sozinho ou ao clicar. Devolve a função que fecha.
 */
export function showToast(message: string, kind: ToastKind = "info", ms: number = DEFAULT_MS[kind]): () => void {
  let host = document.getElementById("toasts");
  if (!host) {
    host = document.createElement("div");
    host.id = "toasts";
    document.body.append(host);
  }
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.textContent = message;
  const close = () => {
    clearTimeout(timer);
    el.remove();
  };
  const timer = setTimeout(close, ms);
  el.addEventListener("click", close);
  host.append(el);
  return close;
}
