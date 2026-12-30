import type { CorPapel, Papel } from "../api";
import type { Editor, Sessao } from "../cadernos/editor";
import {
  ajeitaFormas,
  alternarFormas,
  aoMudarFerramenta,
  CORES,
  CORES_MARCA,
  corAtual,
  definirBorracha,
  definirCor,
  definirLargura,
  diametroDaBorracha,
  escolher,
  estilo,
  FERRAMENTAS,
  type Ferramenta,
  ferramenta,
  larguraDoNivel,
  NIVEL_MAX,
  nivelDaLargura,
} from "../cadernos/ferramentas";
import { botaoIcone, type Icone } from "../cadernos/icones";

const NOMES: Record<Ferramenta, string> = {
  cursor: "Selecionar (V)",
  tinteiro: "Caneta-tinteiro (1)",
  esfera: "Esferográfica (2)",
  lapis: "Lápis (3)",
  marca: "Marca-texto (4)",
  borracha: "Borracha (E)",
  laco: "Laço (L)",
  texto: "Texto (T)",
};
const ATALHOS: Record<string, Ferramenta> = {
  v: "cursor",
  "1": "tinteiro",
  "2": "esfera",
  "3": "lapis",
  "4": "marca",
  e: "borracha",
  l: "laco",
  t: "texto",
};
const PAPEIS: readonly [Papel, string][] = [
  ["liso", "Liso"],
  ["pautado", "Pautado"],
  ["quadriculado", "Quadriculado"],
  ["pontilhado", "Pontilhado"],
];
const FUNDOS: readonly [CorPapel, string][] = [
  ["tema", "Do tema"],
  ["branca", "Branco"],
  ["escura", "Escuro"],
];

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** A barra de ferramentas da versão web: o que o app tem de mais usado, sem menus nem biblioteca. */
export function montarBarra(raiz: HTMLElement, editor: Editor, sessao: Sessao, aoMudarCaderno: () => void) {
  const barra = document.createElement("div");
  barra.className = "web-barra";
  barra.addEventListener("pointerdown", (e) => e.stopPropagation());

  const grupo = () => {
    const g = document.createElement("div");
    g.className = "web-grupo";
    barra.append(g);
    return g;
  };

  const temAjuste = (f: Ferramenta) => f !== "cursor" && f !== "laco";
  const ajuste = document.createElement("div");
  ajuste.className = "web-ajuste";
  ajuste.hidden = true;
  const previa = document.createElement("div");
  previa.className = "web-previa";
  const bolinha = document.createElement("span");
  previa.append(bolinha);
  const nivel = document.createElement("input");
  nivel.type = "range";
  nivel.min = "1";
  nivel.max = String(NIVEL_MAX);
  nivel.className = "web-nivel";
  nivel.setAttribute("aria-label", "Espessura");
  const valor = document.createElement("output");
  const linha = document.createElement("div");
  linha.className = "web-linha";
  linha.append(nivel, valor);
  ajuste.append(previa, linha);
  ajuste.addEventListener("pointerdown", (e) => e.stopPropagation());
  nivel.addEventListener("input", () => {
    const n = Number(nivel.value);
    const f = ferramenta();
    if (f === "borracha") definirBorracha(larguraDoNivel("borracha", n));
    else if (temAjuste(f) && f !== "texto") definirLargura(larguraDoNivel(estilo().caneta, n));
    atualizarAjuste();
  });
  let dono: HTMLElement | null = null;
  function atualizarAjuste(): void {
    const f = ferramenta();
    if (!temAjuste(f) || f === "texto") return;
    const e = estilo();
    const n = f === "borracha" ? nivelDaLargura("borracha", diametroDaBorracha()) : nivelDaLargura(e.caneta, e.largura);
    nivel.value = String(n);
    valor.textContent = String(n);
    const px = f === "borracha" ? diametroDaBorracha() : Math.max(2, e.largura * Math.max(editor.escala, 0.5));
    const d = Math.min(64, Math.max(2, px));
    bolinha.style.width = bolinha.style.height = `${d}px`;
    bolinha.style.background = f === "borracha" ? "transparent" : hex(corAtual());
    bolinha.style.border = f === "borracha" ? "1.5px solid var(--fg)" : "0";
  }
  function abrirAjuste(b: HTMLElement): void {
    dono = b;
    ajuste.hidden = false;
    const r = b.getBoundingClientRect();
    ajuste.style.top = `${r.bottom + 8}px`;
    ajuste.style.left = `${Math.max(8, Math.min(window.innerWidth - 248, r.left + r.width / 2 - 120))}px`;
    atualizarAjuste();
  }
  function fecharAjuste(): void {
    ajuste.hidden = true;
    dono = null;
  }
  function alternarAjuste(b: HTMLElement): void {
    if (dono === b && !ajuste.hidden) fecharAjuste();
    else abrirAjuste(b);
  }
  window.addEventListener("pointerdown", (e) => {
    if (!ajuste.hidden && !ajuste.contains(e.target as Node) && !barra.contains(e.target as Node)) fecharAjuste();
  });
  const botoes = new Map<Ferramenta, HTMLButtonElement>();
  const g1 = grupo();
  for (const f of FERRAMENTAS) {
    const b = botaoIcone(f as Icone, NOMES[f], () => {
      if (ferramenta() === f && temAjuste(f)) alternarAjuste(b);
      else {
        fecharAjuste();
        escolher(f);
      }
    });
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (ferramenta() !== f) escolher(f);
      if (temAjuste(f)) abrirAjuste(b);
    });
    botoes.set(f, b);
    g1.append(b);
  }

  const g2 = grupo();
  const cores = document.createElement("div");
  cores.className = "web-cores";
  g2.append(cores);
  const g3 = grupo();
  const desfazer = botaoIcone("desfazer", "Desfazer (Ctrl+Z)", () => sessao.doc.desfazer());
  const refazer = botaoIcone("refazer", "Refazer (Ctrl+Y)", () => sessao.doc.refazer());
  const formas = botaoIcone("formas", "Endireitar formas ao segurar a caneta", () => alternarFormas());
  g3.append(desfazer, refazer, formas);

  const g4 = grupo();
  const menos = botaoIcone("abaixo", "Afastar (-)", () => editor.zoomNoCentro(1 / 1.25));
  const pct = document.createElement("button");
  pct.type = "button";
  pct.className = "web-pct";
  pct.title = "Ver tudo (0)";
  pct.addEventListener("click", () => editor.verTudo());
  const mais = botaoIcone("acima", "Aproximar (+)", () => editor.zoomNoCentro(1.25));
  g4.append(menos, pct, mais);

  const g5 = grupo();
  const papel = document.createElement("select");
  papel.title = "Papel";
  for (const [v, n] of PAPEIS) papel.append(new Option(n, v));
  papel.value = sessao.caderno.papel;
  papel.addEventListener("change", () => {
    editor.definirPapel(papel.value as Papel);
    aoMudarCaderno();
  });
  const fundo = document.createElement("select");
  fundo.title = "Cor do papel";
  for (const [v, n] of FUNDOS) fundo.append(new Option(n, v));
  fundo.value = sessao.caderno.cor;
  fundo.addEventListener("change", () => {
    editor.definirCorDoPapel(fundo.value as CorPapel);
    aoMudarCaderno();
  });
  const limpar = botaoIcone("lixeira", "Limpar a folha (dá para desfazer)", () => {
    const todos = [...sessao.doc.tracos.values()];
    if (todos.length) sessao.doc.editar(todos, []);
  });
  g5.append(papel, fundo, limpar);

  function atualizar(): void {
    const f = ferramenta();
    for (const [nome, b] of botoes) b.classList.toggle("ativa", nome === f);
    const paleta = (f === "marca" ? CORES_MARCA : CORES) as readonly number[];
    cores.replaceChildren(
      ...paleta.map((c) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "web-cor";
        b.style.background = hex(c);
        b.title = hex(c);
        b.classList.toggle("ativa", c === corAtual());
        b.addEventListener("pointerdown", (e) => e.preventDefault());
        b.addEventListener("click", () => definirCor(c));
        return b;
      }),
    );
    atualizarAjuste();
    desfazer.disabled = !sessao.doc.podeDesfazer;
    refazer.disabled = !sessao.doc.podeRefazer;
    formas.classList.toggle("ativa", ajeitaFormas());
    pct.textContent = `${Math.round(editor.escala * 100)}%`;
  }

  aoMudarFerramenta(atualizar);
  sessao.doc.aoMudar(atualizar);
  raiz.append(barra, ajuste);

  window.addEventListener("keydown", (e) => {
    const alvo = e.target as HTMLElement | null;
    if (alvo && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName))) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "z" && !e.shiftKey) sessao.doc.desfazer();
      else if (k === "y" || (k === "z" && e.shiftKey)) sessao.doc.refazer();
      else if (k === "a") editor.selecionarTudo();
      else return;
      e.preventDefault();
      return;
    }
    if (k === "escape") fecharAjuste();
    else if (k === "delete" || k === "backspace") editor.apagarSelecao();
    else if (k === "0") editor.verTudo();
    else if (k === "+" || k === "=") editor.zoomNoCentro(1.25);
    else if (k === "-") editor.zoomNoCentro(1 / 1.25);
    else if (ATALHOS[k]) escolher(ATALHOS[k]);
    else return;
    e.preventDefault();
  });

  return { atualizar };
}
