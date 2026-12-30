import type { Texto } from "../api";
import { corNaTela } from "../cadernos/ferramentas";
import { POR_PONTO, type Traco } from "../cadernos/traco";
import { pacoteFullpen } from "./pacote";

const MARGEM = 48;
const LADO_MAX = 4096;

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

export interface Folha {
  tracos: readonly Traco[];
  textos: readonly Texto[];
  papel: string;
  cor: string;
  titulo: string;
  criadoEm: number;
  /** O papel está escuro agora (cor "tema" depende do tema do app). */
  escuro: boolean;
}

/** Os cantos da tinta e dos textos, ou `null` com a folha vazia. */
export function caixaDaFolha(f: Pick<Folha, "tracos" | "textos">): [number, number, number, number] | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of f.tracos) {
    const [a, b, c, d] = t.caixa;
    [x0, y0, x1, y1] = [Math.min(x0, a), Math.min(y0, b), Math.max(x1, c), Math.max(y1, d)];
  }
  for (const t of f.textos) {
    [x0, y0, x1, y1] = [
      Math.min(x0, t.x),
      Math.min(y0, t.y),
      Math.max(x1, t.x + t.largura),
      Math.max(y1, t.y + t.altura),
    ];
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

/** Desenha a folha toda, enquadrada no que foi escrito, num canvas 2D. */
export function desenhar(f: Folha): HTMLCanvasElement | null {
  const caixa = caixaDaFolha(f);
  if (!caixa) return null;
  const [x0, y0, x1, y1] = caixa;
  const [w, h] = [x1 - x0, y1 - y0];
  const escala = Math.min(2, (LADO_MAX - 2 * MARGEM) / Math.max(w, h, 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w * escala + 2 * MARGEM));
  c.height = Math.max(1, Math.ceil(h * escala + 2 * MARGEM));
  const g = c.getContext("2d");
  if (!g) return null;
  g.fillStyle = f.escuro ? "#1a1a1a" : "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  g.translate(MARGEM - x0 * escala, MARGEM - y0 * escala);
  g.scale(escala, escala);
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const t of [...f.tracos].sort((a, b) => a.id - b.id)) {
    const cor = t.caneta === "marca" ? t.cor : corNaTela(t.cor, f.escuro);
    g.strokeStyle = g.fillStyle = hex(cor);
    g.lineCap = t.caneta === "lapis" ? "butt" : "round";
    const p = t.pts;
    if (p.length <= POR_PONTO) {
      g.globalAlpha = p[3] ?? 1;
      g.beginPath();
      g.arc(t.ox + p[0], t.oy + p[1], p[2] ?? 1, 0, Math.PI * 2);
      g.fill();
      continue;
    }
    for (let i = POR_PONTO; i < p.length; i += POR_PONTO) {
      const a = i - POR_PONTO;
      g.globalAlpha = p[i + 3];
      g.lineWidth = p[a + 2] + p[i + 2];
      g.beginPath();
      g.moveTo(t.ox + p[a], t.oy + p[a + 1]);
      g.lineTo(t.ox + p[i], t.oy + p[i + 1]);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
  for (const t of f.textos) {
    g.fillStyle = hex(corNaTela(t.cor, f.escuro));
    g.font = `${t.negrito ? "700 " : ""}${t.tamanho}px system-ui, sans-serif`;
    g.textBaseline = "top";
    t.texto.split("\n").forEach((linha, i) => {
      g.fillText(linha, t.x, t.y + i * t.tamanho * 1.3, t.largura);
    });
  }
  return c;
}

function baixar(blob: Blob, nome: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const nomeSeguro = (t: string) => t.replace(/[\\/:*?"<>|]/g, " ").trim() || "Fullpen";

/** Baixa a folha como PNG. Devolve `false` se não há nada escrito. */
export async function baixarImagem(f: Folha): Promise<boolean> {
  const c = desenhar(f);
  if (!c) return false;
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (!blob) return false;
  baixar(blob, `${nomeSeguro(f.titulo)}.png`);
  return true;
}

/** Baixa o caderno no formato `.fullpen`. */
export function baixarCaderno(f: Folha): void {
  const bytes = pacoteFullpen({
    id: crypto.randomUUID(),
    titulo: f.titulo,
    criadoEm: f.criadoEm,
    papel: f.papel,
    cor: f.cor,
    tracos: f.tracos,
    textos: f.textos,
  });
  baixar(new Blob([bytes as BlobPart], { type: "application/zip" }), `${nomeSeguro(f.titulo)}.fullpen`);
}
