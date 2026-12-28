/** Contas de cor do seletor: sem DOM, para testar. Matiz em graus (0 a 360); saturação e valor de 0 a 1. */

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

/** `0xRRGGBB` para matiz, saturação e valor. */
export function rgbParaHsv(cor: number): Hsv {
  const r = ((cor >> 16) & 255) / 255;
  const g = ((cor >> 8) & 255) / 255;
  const b = (cor & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** Matiz, saturação e valor para `0xRRGGBB`. */
export function hsvParaRgb({ h, s, v }: Hsv): number {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const byte = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  return (byte(f(5)) << 16) | (byte(f(3)) << 8) | byte(f(1));
}

export const paraHex = (cor: number): string => `#${cor.toString(16).padStart(6, "0")}`;

/** `#abc`, `abc`, `#aabbcc` ou `aabbcc`; qualquer outra coisa é `null`. */
export function lerHex(texto: string): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(texto.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return Number.parseInt(h, 16);
}
