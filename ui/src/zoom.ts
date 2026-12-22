import { getCurrentWebview } from "@tauri-apps/api/webview";
import { readSetting, writeSetting } from "./prefs";

/** Zoom da janela inteira (menus, painéis, conteúdo), em porcentagem. 100 é o tamanho de sempre. */
export const ZOOM_MIN = 25;
export const ZOOM_MAX = 500;
export const ZOOM_PRESETS = [50, 75, 100, 125, 150, 200, 300];
/** Passo do Ctrl+= / Ctrl+-; a roda (Ctrl+scroll) anda de 5 em 5 por clique. */
export const ZOOM_KEY_STEP = 10;
export const ZOOM_WHEEL_STEP = 5;

export const clampZoom = (z: number) =>
  Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(Number.isFinite(z) ? z : 100)));

/** Novo zoom depois de girar a roda: `deltaY` de um clique (100) vale um passo; o touchpad anda em fração. */
export const wheelZoom = (zoom: number, deltaY: number) => clampZoom(zoom - (deltaY / 100) * ZOOM_WHEEL_STEP);

/** Próximo valor "redondo" na direção `dir`, para o teclado cair em 90, 100, 110… */
export const stepZoom = (zoom: number, dir: 1 | -1) =>
  clampZoom(
    dir > 0
      ? (Math.floor(zoom / ZOOM_KEY_STEP) + 1) * ZOOM_KEY_STEP
      : (Math.ceil(zoom / ZOOM_KEY_STEP) - 1) * ZOOM_KEY_STEP,
  );

const KEY = "zoom";
const listeners = new Set<(z: number) => void>();
let zoom = 100;

/** Avisa quando o zoom muda (a barra de status mostra o valor). Devolve a função que cancela. */
export function onZoomChange(fn: (z: number) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const currentZoom = () => zoom;

function applyToWebview(): void {
  try {
    // exige a permissão core:webview:allow-set-webview-zoom em capabilities/default.json
    void getCurrentWebview()
      .setZoom(zoom / 100)
      .catch(() => {});
  } catch {
    /* fora do Tauri (navegador, teste): só não aplica */
  }
}

/** Lê o zoom lembrado e o aplica à janela. Chame uma vez no boot. */
export function loadZoom(): number {
  zoom = clampZoom(readSetting(KEY, 100));
  if (zoom !== 100) applyToWebview();
  return zoom;
}

/** Aplica e lembra o zoom (vale também para as próximas aberturas). */
export function setZoom(z: number): void {
  zoom = clampZoom(z);
  writeSetting(KEY, zoom);
  applyToWebview();
  for (const fn of listeners) fn(zoom);
}

export const zoomIn = () => setZoom(stepZoom(zoom, 1));
export const zoomOut = () => setZoom(stepZoom(zoom, -1));
export const zoomReset = () => setZoom(100);

/** Ctrl + roda do mouse: zoom fino. Devolve a função que desliga. */
export function installZoomWheel(
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): () => void {
  const onWheel = (ev: Event) => {
    const e = ev as WheelEvent;
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(wheelZoom(zoom, e.deltaY));
  };
  target.addEventListener("wheel", onWheel, { passive: false, capture: true });
  return () => target.removeEventListener("wheel", onWheel, { capture: true });
}
