import type { CorPapel, Papel } from "../api";
import { aplicarOrdem, type Modo } from "../cadernos/barra-layout";
import type { Editor, Sessao } from "../cadernos/editor";
import {
  ajeitaFormas,
  alternarFormas,
  aoMudarFerramenta,
  CORES,
  CORES_MARCA,
  corAtual,
  corNaTela,
  definirCor,
  diametroDaBorracha,
  escolher,
  estilo,
  estiloTexto,
  FERRAMENTAS,
  type Ferramenta,
  favoritaNaMao,
  favoritas,
  ferramenta,
  moverFavorita,
  nivelDaLargura,
  temOpcoes,
  tirarFavorita,
  usarFavorita,
} from "../cadernos/ferramentas";
import { botaoIcone, type Icone } from "../cadernos/icones";
import { abrirOpcoes, fecharOpcoes, opcoesAbertas } from "../cadernos/opcoes";
import { ligarReordenacao } from "../cadernos/reordenar-toque";
import { abrirSeletor, fecharSeletor, seletorAberto } from "../cadernos/seletor-cor";
import { showMenuAt } from "../popup";
import { readSetting, writeSetting } from "../prefs";
import { baixarCaderno, baixarImagem, type Folha } from "./exportar";

const NOMES: Record<Ferramenta, string> = {
  cursor: "Selecionar (V)",
  tinteiro: "Caneta-tinteiro (1)",
  esfera: "Esferográfica (2)",
  lapis: "Lápis (3)",
  marca: "Marca-texto (4)",
  borracha: "Borracha (E)",
  laco: "Laço (L)",
  texto: "Texto (T)",
  forma: "Formas (S)",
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
  s: "forma",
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
const MODO: Modo = "cima";
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/**
 * A barra da versão web. Usa o mesmo visual (`.barra`) e os mesmos painéis do app: opções da
 * ferramenta (clicar de novo, ou botão direito), favoritas e o seletor de cor.
 */
export function montarBarra(
  raiz: HTMLElement,
  editor: Editor,
  sessao: Sessao,
  aoMudarCaderno: () => void,
  folha: () => Folha,
) {
  const barra = document.createElement("div");
  barra.className = "barra";
  barra.setAttribute("role", "toolbar");
  const grupo = (classe = "") => {
    const g = document.createElement("div");
    g.className = `grupo ${classe}`.trim();
    return g;
  };
  const sep = () => {
    const s = document.createElement("span");
    s.className = "sep";
    return s;
  };

  let tamanho: HTMLButtonElement | null = null;
  const abrir = (ancora: HTMLElement) => {
    fecharSeletor();
    abrirOpcoes(ancora, raiz, MODO, () => {});
  };

  const gFerr = grupo();
  const CHAVE_ORDEM = "web.ordemFerramentas";
  const ordemSalva = readSetting<unknown>(CHAVE_ORDEM, [], (_v): _v is unknown => true);
  const ordem = aplicarOrdem(
    FERRAMENTAS,
    Array.isArray(ordemSalva) ? ordemSalva.filter((i) => typeof i === "string") : [],
  );
  for (const f of ordem) {
    const b = botaoIcone(f as Icone, NOMES[f], () => {
      if (ferramenta() === f && temOpcoes(f)) {
        if (opcoesAbertas()) fecharOpcoes();
        else abrir(b);
      } else escolher(f);
    });
    b.dataset.ferramenta = f;
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (ferramenta() !== f) escolher(f);
      if (temOpcoes(f)) abrir(b);
    });
    gFerr.append(b);
  }

  // segurar e arrastar: ferramentas e favoritas trocam de lugar, sempre dentro do próprio grupo
  const botoesDaFerramenta = () => [...gFerr.querySelectorAll<HTMLElement>("[data-ferramenta]")];
  ligarReordenacao({
    container: gFerr,
    itens: botoesDaFerramenta,
    aoSoltar: () =>
      writeSetting(
        CHAVE_ORDEM,
        botoesDaFerramenta().map((b) => b.dataset.ferramenta ?? ""),
      ),
  });
  const gFav = grupo("favoritas");
  ligarReordenacao({
    container: gFav,
    itens: () => [...gFav.querySelectorAll<HTMLElement>(".bi")],
    aoSoltar: (de, para) => moverFavorita(de, para),
  });
  const gCores = grupo();
  tamanho = document.createElement("button");
  tamanho.type = "button";
  tamanho.className = "tamanho";
  tamanho.title = "Tamanho e opções (clique de novo na ferramenta, ou botão direito)";
  tamanho.addEventListener("mousedown", (e) => e.preventDefault());
  tamanho.addEventListener("click", () => {
    if (opcoesAbertas()) fecharOpcoes();
    else if (tamanho) abrir(tamanho);
  });

  const gDesf = grupo();
  const desfazer = botaoIcone("desfazer", "Desfazer (Ctrl+Z)", () => sessao.doc.desfazer());
  const refazer = botaoIcone("refazer", "Refazer (Ctrl+Y)", () => sessao.doc.refazer());
  const formas = botaoIcone("formas", "Endireitar formas ao segurar a caneta", () => alternarFormas());
  gDesf.append(desfazer, refazer, formas);

  const gZoom = grupo();
  const menos = botaoIcone("abaixo", "Afastar (-)", () => editor.zoomNoCentro(1 / 1.25));
  const pct = document.createElement("button");
  pct.type = "button";
  pct.className = "web-pct";
  pct.title = "Ver tudo (0)";
  pct.addEventListener("click", () => editor.verTudo());
  const mais = botaoIcone("acima", "Aproximar (+)", () => editor.zoomNoCentro(1.25));
  gZoom.append(menos, pct, mais);

  const gPapel = grupo();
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
  const exportar = botaoIcone("importar", "Exportar", (b) => {
    const r = b.getBoundingClientRect();
    showMenuAt(r.left, r.bottom + 4, [
      {
        label: "Baixar como imagem (PNG)",
        action: () => {
          void baixarImagem(folha()).then((ok) => ok || alert("A folha está vazia."));
        },
      },
      { label: "Baixar como caderno (.fullpen)", action: () => baixarCaderno(folha()) },
    ]);
  });
  gPapel.append(papel, fundo, limpar, exportar);

  barra.append(gFerr, sep(), gFav, gCores, tamanho, sep(), gDesf, sep(), gZoom, sep(), gPapel);
  raiz.append(barra);

  function cores(): void {
    const f = ferramenta();
    const marca = estilo().caneta === "marca" && f !== "texto";
    const paleta: readonly number[] = marca ? CORES_MARCA : CORES;
    const atual = corAtual();
    const amostra = (c: number) => hex(marca ? c : corNaTela(c, editor.escuro));
    const pintar = (c: number) => (editor.temSelecao ? editor.pintarSelecao(c) : definirCor(c));
    const outra = document.createElement("button");
    outra.type = "button";
    outra.className = "cor outra";
    outra.title = "Outra cor";
    outra.classList.toggle("ativo", !paleta.includes(atual));
    if (!paleta.includes(atual)) outra.style.setProperty("--cor-outra", hex(atual));
    outra.addEventListener("mousedown", (e) => e.preventDefault());
    outra.addEventListener("click", () => {
      if (seletorAberto()) return fecharSeletor();
      fecharOpcoes();
      abrirSeletor(outra, raiz, MODO, corAtual(), pintar);
    });
    gCores.replaceChildren(
      ...paleta.map((c) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = c === atual ? "cor ativo" : "cor";
        b.style.backgroundColor = amostra(c);
        b.title = hex(c);
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", () => pintar(c));
        return b;
      }),
      outra,
    );
  }

  function guardadas(): void {
    const naMao = favoritaNaMao();
    const botoes = favoritas().map((fav, i) => {
      const nome = `${NOMES[fav.caneta]}, ${nivelDaLargura(fav.caneta, fav.largura)}`;
      const b = botaoIcone(fav.caneta, nome, () => usarFavorita(fav));
      b.classList.toggle("ativo", i === naMao);
      const tinta = document.createElement("span");
      tinta.className = "tinta";
      tinta.style.backgroundColor = hex(fav.caneta === "marca" ? fav.cor : corNaTela(fav.cor, editor.escuro));
      b.append(tinta);
      b.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        showMenuAt(e.clientX, e.clientY, [{ label: "Tirar das favoritas", action: () => tirarFavorita(i) }]);
      });
      return b;
    });
    gFav.replaceChildren(...botoes);
    if (botoes.length) {
      const s = sep();
      gFav.append(s);
    }
  }

  function atualizar(): void {
    const f = ferramenta();
    for (const b of barra.querySelectorAll<HTMLElement>("[data-ferramenta]"))
      b.classList.toggle("ativo", b.dataset.ferramenta === f);
    cores();
    guardadas();
    if (tamanho) {
      tamanho.hidden = !temOpcoes(f);
      const e = estilo();
      tamanho.textContent = String(
        f === "texto"
          ? Math.round(estiloTexto().tamanho)
          : f === "borracha"
            ? nivelDaLargura(f, diametroDaBorracha())
            : nivelDaLargura(e.caneta, e.largura),
      );
    }
    desfazer.disabled = !sessao.doc.podeDesfazer;
    refazer.disabled = !sessao.doc.podeRefazer;
    formas.classList.toggle("ativo", ajeitaFormas());
    pct.textContent = `${Math.round(editor.escala * 100)}%`;
  }

  aoMudarFerramenta(atualizar);
  sessao.doc.aoMudar(atualizar);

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
    if (k === "delete" || k === "backspace") editor.apagarSelecao();
    else if (k === "0") editor.verTudo();
    else if (k === "+" || k === "=") editor.zoomNoCentro(1.25);
    else if (k === "-") editor.zoomNoCentro(1 / 1.25);
    else if (ATALHOS[k]) escolher(ATALHOS[k]);
    else return;
    e.preventDefault();
  });

  return { atualizar };
}
