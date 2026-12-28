import { t } from "../texto";
import { type Modo, posicionarPainel } from "./barra-layout";
import { type Hsv, hsvParaRgb, lerHex, paraHex, rgbParaHsv } from "./cor-hsv";

/** O seletor de cor da barra: roda de matiz com um quadrado de saturação e brilho dentro, já aberto na cor em uso. */

const TAM = 216;
const CENTRO = TAM / 2;
const RAIO = TAM / 2 - 2;
const ESPESSURA = 22;
const RAIO_DENTRO = RAIO - ESPESSURA - 6;
/** Meio lado do quadrado: ele cabe inteiro dentro do círculo interno. */
const LADO = Math.floor(RAIO_DENTRO / Math.SQRT2);

let fechar: (() => void) | null = null;

export const seletorAberto = (): boolean => fechar !== null;
export const fecharSeletor = (): void => fechar?.();

function desenhar(c: HTMLCanvasElement, hsv: Hsv): void {
  const g = c.getContext("2d");
  if (!g) return;
  const dpr = devicePixelRatio || 1;
  c.width = Math.round(TAM * dpr);
  c.height = Math.round(TAM * dpr);
  g.scale(dpr, dpr);
  g.clearRect(0, 0, TAM, TAM);
  // roda de matiz: o anel
  const cone = g.createConicGradient(-Math.PI / 2, CENTRO, CENTRO);
  for (let i = 0; i <= 12; i++) cone.addColorStop(i / 12, paraHex(hsvParaRgb({ h: i * 30, s: 1, v: 1 })));
  g.strokeStyle = cone;
  g.lineWidth = ESPESSURA;
  g.beginPath();
  g.arc(CENTRO, CENTRO, RAIO - ESPESSURA / 2, 0, Math.PI * 2);
  g.stroke();
  // quadrado: saturação para a direita, brilho para cima
  const [x0, y0, l] = [CENTRO - LADO, CENTRO - LADO, LADO * 2];
  g.fillStyle = paraHex(hsvParaRgb({ h: hsv.h, s: 1, v: 1 }));
  g.fillRect(x0, y0, l, l);
  const branco = g.createLinearGradient(x0, 0, x0 + l, 0);
  branco.addColorStop(0, "#fff");
  branco.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = branco;
  g.fillRect(x0, y0, l, l);
  const preto = g.createLinearGradient(0, y0, 0, y0 + l);
  preto.addColorStop(0, "rgba(0,0,0,0)");
  preto.addColorStop(1, "#000");
  g.fillStyle = preto;
  g.fillRect(x0, y0, l, l);
  // as duas alças
  const alca = (x: number, y: number, cor: number) => {
    g.beginPath();
    g.arc(x, y, 9, 0, Math.PI * 2);
    g.fillStyle = paraHex(cor);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = "#fff";
    g.stroke();
    g.lineWidth = 1;
    g.strokeStyle = "rgba(0,0,0,0.45)";
    g.beginPath();
    g.arc(x, y, 10.5, 0, Math.PI * 2);
    g.stroke();
  };
  const ang = (hsv.h * Math.PI) / 180 - Math.PI / 2;
  const rm = RAIO - ESPESSURA / 2;
  alca(CENTRO + Math.cos(ang) * rm, CENTRO + Math.sin(ang) * rm, hsvParaRgb({ h: hsv.h, s: 1, v: 1 }));
  alca(x0 + hsv.s * l, y0 + (1 - hsv.v) * l, hsvParaRgb(hsv));
}

/** Abre o seletor perto de `ancora`, já na cor `inicial`; `aoEscolher` roda ao soltar o dedo ou confirmar o código. */
export function abrirSeletor(
  ancora: HTMLElement,
  area: HTMLElement,
  modo: Modo,
  inicial: number,
  aoEscolher: (cor: number) => void,
): void {
  fecharSeletor();
  let hsv = rgbParaHsv(inicial);
  const el = document.createElement("div");
  el.className = "seletor-cor";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", t("cadernos.outraCor"));

  const canvas = document.createElement("canvas");
  canvas.className = "seletor-roda";
  canvas.style.width = `${TAM}px`;
  canvas.style.height = `${TAM}px`;
  canvas.setAttribute("aria-hidden", "true");

  const linha = document.createElement("div");
  linha.className = "seletor-linha";
  const antes = document.createElement("span");
  antes.className = "seletor-amostra";
  antes.title = t("cadernos.corAnterior");
  antes.style.backgroundColor = paraHex(inicial);
  const agora = document.createElement("span");
  agora.className = "seletor-amostra";
  const campo = document.createElement("input");
  campo.type = "text";
  campo.className = "seletor-hex";
  campo.maxLength = 7;
  campo.spellcheck = false;
  campo.autocapitalize = "off";
  campo.setAttribute("aria-label", t("cadernos.codigoCor"));
  const usar = document.createElement("button");
  usar.type = "button";
  usar.className = "seletor-usar";
  usar.textContent = t("cadernos.usarCor");
  linha.append(antes, agora, campo, usar);
  el.append(canvas, linha);

  const cor = () => hsvParaRgb(hsv);
  const atualizar = (foco = false) => {
    desenhar(canvas, hsv);
    agora.style.backgroundColor = paraHex(cor());
    if (!foco) campo.value = paraHex(cor());
  };
  atualizar();
  area.append(el);

  const [r, a] = [ancora.getBoundingClientRect(), area.getBoundingClientRect()];
  const onde = posicionarPainel(
    { esquerda: r.left - a.left, topo: r.top - a.top, largura: r.width, altura: r.height },
    { largura: el.offsetWidth, altura: el.offsetHeight },
    { largura: a.width, altura: a.height },
    modo,
  );
  el.style.left = `${onde.x}px`;
  el.style.top = `${onde.y}px`;

  // arrastar começa no anel ou no quadrado e continua nele, mesmo que o dedo saia
  let alvo: "anel" | "quadro" | null = null;
  const ponto = (e: PointerEvent) => {
    const b = canvas.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * TAM, y: ((e.clientY - b.top) / b.height) * TAM };
  };
  const mover = (e: PointerEvent) => {
    const { x, y } = ponto(e);
    if (alvo === "anel") {
      const graus = (Math.atan2(y - CENTRO, x - CENTRO) * 180) / Math.PI + 90;
      hsv = { ...hsv, h: (graus + 360) % 360 };
    } else if (alvo === "quadro") {
      const s = (x - (CENTRO - LADO)) / (LADO * 2);
      const v = 1 - (y - (CENTRO - LADO)) / (LADO * 2);
      hsv = { ...hsv, s: Math.max(0, Math.min(1, s)), v: Math.max(0, Math.min(1, v)) };
    }
    atualizar();
  };
  canvas.addEventListener("pointerdown", (e) => {
    const { x, y } = ponto(e);
    const dentro = Math.abs(x - CENTRO) <= LADO + 6 && Math.abs(y - CENTRO) <= LADO + 6;
    alvo = dentro ? "quadro" : Math.hypot(x - CENTRO, y - CENTRO) > RAIO_DENTRO ? "anel" : null;
    if (!alvo) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    mover(e);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (alvo) mover(e);
  });
  const soltar = () => {
    if (!alvo) return;
    alvo = null;
    aoEscolher(cor());
  };
  canvas.addEventListener("pointerup", soltar);
  canvas.addEventListener("pointercancel", soltar);

  const confirmarCodigo = () => {
    const c = lerHex(campo.value);
    if (c === null) {
      campo.value = paraHex(cor());
      return;
    }
    // sem tocar na matiz de um cinza ou preto: a roda não pula
    const novo = rgbParaHsv(c);
    hsv = novo.s === 0 || novo.v === 0 ? { ...novo, h: hsv.h } : novo;
    atualizar();
    aoEscolher(c);
  };
  campo.addEventListener("input", () => {
    const c = lerHex(campo.value);
    campo.classList.toggle("invalido", c === null && campo.value !== "");
    if (c !== null) {
      hsv = rgbParaHsv(c);
      atualizar(true);
    }
  });
  campo.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      confirmarCodigo();
    }
  });
  campo.addEventListener("change", confirmarCodigo);
  usar.addEventListener("click", () => {
    aoEscolher(cor());
    fecharSeletor();
  });

  const fora = (e: Event) => {
    const alvoEl = e.target as Element;
    if (!el.contains(alvoEl) && !ancora.contains(alvoEl)) fecharSeletor();
  };
  const tecla = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    fecharSeletor();
  };
  document.addEventListener("pointerdown", fora, true);
  document.addEventListener("keydown", tecla, true);
  fechar = () => {
    fechar = null;
    document.removeEventListener("pointerdown", fora, true);
    document.removeEventListener("keydown", tecla, true);
    el.remove();
  };
}
