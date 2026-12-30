/** Ícones de traço, 20 x 20, na cor do texto. */
const DESENHOS = {
  cursor: "M5 2.8v13.4l3.6-3.4 2.2 4.7 2.3-1.1-2.2-4.6h4.9z",
  tinteiro: "M10 2.5 6 9l1.6 5.5h4.8L14 9zM10 2.5V9M7.6 17.5h4.8",
  esfera: "M13.5 3.2l3.3 3.3L7 16.3l-4 .7.7-4zM11.5 5.2l3.3 3.3",
  lapis: "M4 13.5 13 4.5l2.5 2.5-9 9L3.5 17zM11.2 6.3l2.5 2.5M4 13.5l2.5 2.5",
  marca: "M7 9.5l5-6 4 3.4-5 6zM7 9.5l-1.6 3L8 14.8l3-1.9M5.4 12.5 3.5 16h3.7L8 14.8",
  borracha:
    "M8.5 16.5 3.8 11.8a1.4 1.4 0 0 1 0-2l5.9-5.9a1.4 1.4 0 0 1 2 0l4.5 4.5a1.4 1.4 0 0 1 0 2l-6.1 6.1zM6.8 6.8l6.5 6.5M8.5 16.5H17",
  laco: "M10 3.5c4 0 7 2 7 4.7s-3 4.7-7 4.7-7-2-7-4.7 3-4.7 7-4.7zM6.2 12.2c-1.6.8-1.8 2.6-.3 3.1 1.3.4 2.2-.8 1.6-2.4M6 15.3c0 1-.5 1.7-1.5 2.2",
  cadeado: "M5.5 9h9v7.5h-9zM7.5 9V6.5a2.5 2.5 0 0 1 5 0V9M10 12v1.5",
  formas: "M3.5 3.5h8.5v8.5H3.5zM12 8.1a4.3 4.3 0 1 1-3.9 3.9",
  forma: "M7 3.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM12.5 8.5l4.3 8H8.2z",
  elipse: "M10 4.5c3.9 0 7 2.5 7 5.5s-3.1 5.5-7 5.5-7-2.5-7-5.5 3.1-5.5 7-5.5z",
  retangulo: "M3.5 5.5h13v9h-13z",
  triangulo: "M10 3.8 16.8 16H3.2z",
  losango: "M10 2.8 17 10l-7 7.2L3 10z",
  reta: "M4 16 16 4",
  seta: "M4 16 16 4M9.5 4H16v6.5",
  desfazer: "M7.5 4 4 7.5 7.5 11M4 7.5h7.5a4.3 4.3 0 0 1 0 8.6H8",
  refazer: "M12.5 4 16 7.5 12.5 11M16 7.5H8.5a4.3 4.3 0 0 0 0 8.6H12",
  mais: "M5 10h.01M10 10h.01M15 10h.01",
  alca: "M7.5 5h.01M12.5 5h.01M7.5 10h.01M12.5 10h.01M7.5 15h.01M12.5 15h.01",
  lateral: "M7 3.5h6v13H7zM3.5 5.5v9M16.5 5.5v9",
  adicionar: "M10 4v12M4 10h12",
  fechar: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  biblioteca: "M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z",
  pasta: "M2.8 5.5a1 1 0 0 1 1-1h3.7l1.8 2h7a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H3.8a1 1 0 0 1-1-1z",
  importar: "M10 3v9M6.5 8.5 10 12l3.5-3.5M3.5 12.5v3a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-3",
  pdf: "M5 2.5h6.5L15.5 6.5v11H5zM11.5 2.5v4h4M7.5 11h5M7.5 14h5",
  procurar: "M9 3.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM13 13l3.8 3.8",
  texto: "M4 6V4h12v2M10 4v12M7.5 16h5",
  estrela: "M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z",
  acima: "M5 12.5l5-5 5 5",
  abaixo: "M5 7.5l5 5 5-5",
  duplicar: "M7 7h9.5v9.5H7zM13 7V3.5H3.5V13H7",
  lixeira: "M4 5.5h12M8 5.5v-2h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5M11.5 8.5v5",
} as const;

export type Icone = keyof typeof DESENHOS;

export function icone(nome: Icone): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icone");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", DESENHOS[nome]);
  svg.append(p);
  return svg;
}

/** Botão só com ícone. Não rouba o foco: o teclado continua sendo o da folha. */
export function botaoIcone(nome: Icone, dica: string, aoClicar: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "bi";
  b.title = dica;
  b.setAttribute("aria-label", dica);
  b.append(icone(nome));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => aoClicar(b));
  return b;
}
