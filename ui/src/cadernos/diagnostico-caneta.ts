/**
 * Diagnóstico da caneta: um painel fixo com o que o sistema entrega a cada evento de ponteiro
 * (tipo, `button`, `buttons`, pressão). Serve para descobrir como o botão lateral chega no aparelho;
 * fica desligado até a pessoa ligá-lo e não grava nada.
 */
const EVENTOS = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
  "contextmenu",
  "touchstart",
  "touchend",
  "mousedown",
  "mouseup",
] as const;
const MAX_LINHAS = 12;

let painel: HTMLElement | null = null;
let parar: (() => void) | null = null;

export const diagnosticoLigado = () => painel !== null;

export function alternarDiagnostico(): void {
  if (painel) {
    parar?.();
    painel.remove();
    painel = null;
    parar = null;
    return;
  }
  const el = document.createElement("pre");
  el.className = "diagnostico-caneta";
  el.textContent = "…";
  document.body.append(el);
  painel = el;
  const linhas: string[] = [];
  let ultimo = "";
  const ouvir = (e: Event) => {
    const p = e as PointerEvent;
    if (e.type === "pointermove" && p.pointerType === "touch") return;
    const l = `${e.type.replace("pointer", "")} ${p.pointerType ?? "-"} b${p.button ?? "-"} bs${p.buttons ?? "-"} p${(p.pressure ?? 0).toFixed(2)}${p.pointerType === "touch" ? ` w${Math.round(p.width)}` : ""}`;
    if (l === ultimo) return;
    ultimo = l;
    linhas.push(l);
    if (linhas.length > MAX_LINHAS) linhas.shift();
    el.textContent = linhas.join("\n");
  };
  const nativo = (e: Event) => {
    const d = (e as CustomEvent<{ a: number; b: number; k: boolean; p: number }>).detail;
    const l = `nat a${d.a} bs${d.b} p${d.p.toFixed(2)}`;
    if (l === ultimo) return;
    ultimo = l;
    linhas.push(l);
    if (linhas.length > MAX_LINHAS) linhas.shift();
    el.textContent = linhas.join("\n");
  };
  window.addEventListener("fp-pen", nativo);
  for (const t of EVENTOS) document.addEventListener(t, ouvir, { capture: true, passive: true });
  parar = () => {
    window.removeEventListener("fp-pen", nativo);
    for (const t of EVENTOS) document.removeEventListener(t, ouvir, { capture: true });
  };
}
