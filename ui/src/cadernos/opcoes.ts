import { t } from "../texto";
import { isDark } from "../theme";
import { type Modo, posicionarPainel } from "./barra-layout";
import { controle } from "./controle";
import {
  alternarApagaInteiro,
  alternarFavorita,
  alternarProporcional,
  aoMudarFerramenta,
  apagaInteiro,
  cabeFavorita,
  corNaTela,
  definirBorracha,
  definirFirmeza,
  definirForma,
  definirLargura,
  definirPressao,
  definirTexto,
  diametroDaBorracha,
  estilo,
  estiloTexto,
  FAVORITAS_MAX,
  type Ferramenta,
  favoritaNaMao,
  ferramenta,
  firmeza,
  formaEscolhida,
  formaProporcional,
  larguraDoNivel,
  NIVEL_MAX,
  nivelDaLargura,
  TAMANHO_TEXTO,
} from "./ferramentas";
import { TIPOS_FORMA } from "./formas";
import { botaoIcone } from "./icones";
import { type Estilo, Pena } from "./pena";
import { POR_PONTO } from "./traco";

/** O painel que abre ao clicar de novo na ferramenta que já está na mão: tamanho, pressão, jeito de apagar. */

const AMOSTRA = { largura: 232, altura: 48 };

/** Um risco que começa leve, aperta no meio e volta: mostra tamanho e pressão antes de escrever. */
function pintarAmostra(c: HTMLCanvasElement, e: Estilo): void {
  const g = c.getContext("2d");
  if (!g) return;
  const { largura, altura } = AMOSTRA;
  const dpr = devicePixelRatio || 1;
  c.width = Math.round(largura * dpr);
  c.height = Math.round(altura * dpr);
  g.scale(dpr, dpr);
  const n = 64;
  const ponto = (i: number) => ({
    x: 24 + ((largura - 48) * i) / n,
    y: altura / 2 - Math.sin((i / n) * Math.PI * 2) * 9,
    pressao: 0.08 + 0.92 * Math.sin((i / n) * Math.PI) ** 2,
    inclinacao: 0,
    t: i * 8,
  });
  const pena = new Pena({ ...e, largura: Math.min(e.largura, 34) }, 1, ponto(0));
  for (let i = 1; i <= n; i++) pena.adicionar(ponto(i));
  const { pts, ox, oy } = pena.terminar(0);
  g.strokeStyle = `#${corNaTela(e.cor, e.caneta !== "marca" && isDark())
    .toString(16)
    .padStart(6, "0")}`;
  // com opacidade, pontas redondas se somariam nas emendas
  g.lineCap = e.caneta === "lapis" ? "butt" : "round";
  for (let i = POR_PONTO; i < pts.length; i += POR_PONTO) {
    const a = i - POR_PONTO;
    g.globalAlpha = pts[i + 3];
    g.lineWidth = pts[a + 2] + pts[i + 2];
    g.beginPath();
    g.moveTo(ox + pts[a], oy + pts[a + 1]);
    g.lineTo(ox + pts[i], oy + pts[i + 1]);
    g.stroke();
  }
}

/** Uma escolha entre duas, lado a lado. */
function escolha(rotulo: string, opcoes: readonly [string, string], segunda: () => boolean, trocar: () => void) {
  const el = document.createElement("div");
  el.className = "escolha";
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", rotulo);
  const botoes = opcoes.map((texto, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = texto;
    b.addEventListener("click", () => {
      if (segunda() !== (i === 1)) trocar();
    });
    return b;
  });
  el.append(...botoes);
  const mostrar = () => {
    botoes.forEach((b, i) => {
      b.setAttribute("aria-pressed", String(segunda() === (i === 1)));
    });
  };
  return { el, mostrar };
}

/** Preenche o painel e devolve a função que o põe em dia com as escolhas. */
function montar(el: HTMLElement, cabeca: HTMLElement, f: Ferramenta): () => void {
  if (f === "borracha") {
    const tamanho = controle({
      rotulo: t("cadernos.tamanho"),
      min: 1,
      max: NIVEL_MAX,
      valor: nivelDaLargura("borracha", diametroDaBorracha()),
      aoMudar: (n) => definirBorracha(larguraDoNivel("borracha", n)),
    });
    const modo = escolha(
      t("cadernos.apagar"),
      [t("cadernos.apagarTrecho"), t("cadernos.apagarTraco")],
      apagaInteiro,
      alternarApagaInteiro,
    );
    el.append(tamanho.el, modo.el);
    return () => {
      tamanho.mostrar(nivelDaLargura("borracha", diametroDaBorracha()));
      modo.mostrar();
    };
  }
  if (f === "texto") {
    const tamanho = controle({
      rotulo: t("cadernos.tamanho"),
      min: TAMANHO_TEXTO[0],
      max: TAMANHO_TEXTO[1],
      valor: estiloTexto().tamanho,
      aoMudar: (n) => definirTexto({ tamanho: n }),
    });
    const peso = escolha(
      t("cadernos.peso"),
      [t("cadernos.normal"), t("cadernos.negrito")],
      () => estiloTexto().negrito,
      () => definirTexto({ negrito: !estiloTexto().negrito }),
    );
    el.append(tamanho.el, peso.el);
    return () => {
      tamanho.mostrar(Math.round(estiloTexto().tamanho));
      peso.mostrar();
    };
  }

  if (f === "forma") {
    const { caneta } = estilo();
    const tipos = document.createElement("div");
    tipos.className = "formas-tipos";
    tipos.setAttribute("role", "group");
    tipos.setAttribute("aria-label", t("cadernos.formaTipo"));
    const botoes = TIPOS_FORMA.map((tipo) => {
      const b = botaoIcone(tipo, t(`cadernos.formaTipos.${tipo}`), () => definirForma(tipo));
      b.dataset.tipo = tipo;
      return b;
    });
    tipos.append(...botoes);
    const proporcao = escolha(
      t("cadernos.proporcao"),
      [t("cadernos.proporcaoLivre"), t("cadernos.proporcaoFixa")],
      formaProporcional,
      alternarProporcional,
    );
    const dica = document.createElement("p");
    dica.className = "muted";
    dica.textContent = t("cadernos.formaDica");
    const tamanho = controle({
      rotulo: t("cadernos.tamanho"),
      min: 1,
      max: NIVEL_MAX,
      valor: nivelDaLargura(caneta, estilo().largura),
      aoMudar: (n) => definirLargura(larguraDoNivel(caneta, n)),
    });
    el.append(tipos, proporcao.el, tamanho.el, dica);
    return () => {
      for (const b of botoes) {
        const ativo = b.dataset.tipo === formaEscolhida();
        b.classList.toggle("ativo", ativo);
        b.setAttribute("aria-pressed", String(ativo));
      }
      proporcao.mostrar();
      tamanho.mostrar(nivelDaLargura(caneta, estilo().largura));
    };
  }

  const { caneta } = estilo();
  const estrela = botaoIcone("estrela", "", alternarFavorita);
  cabeca.append(estrela);
  const amostra = document.createElement("canvas");
  amostra.className = "amostra";
  amostra.setAttribute("aria-hidden", "true");
  const tamanho = controle({
    rotulo: t("cadernos.tamanho"),
    min: 1,
    max: NIVEL_MAX,
    valor: nivelDaLargura(caneta, estilo().largura),
    aoMudar: (n) => definirLargura(larguraDoNivel(caneta, n)),
  });
  el.append(amostra, tamanho.el);
  const pressao = controle({
    rotulo: t("cadernos.pressao"),
    min: 0,
    max: 100,
    valor: estilo().pressao,
    pontas: [t("cadernos.pressaoNada"), t("cadernos.pressaoMuito")],
    aoMudar: definirPressao,
  });
  const forca = controle({
    rotulo: t("cadernos.firmeza"),
    min: 0,
    max: 100,
    valor: firmeza(),
    pontas: [t("cadernos.firmezaLeve"), t("cadernos.firmezaForte")],
    aoMudar: definirFirmeza,
  });
  // o marca-texto tem sempre a mesma largura
  if (caneta !== "marca") {
    const dica = document.createElement("p");
    dica.className = "muted";
    dica.textContent = t("cadernos.firmezaDica");
    el.append(pressao.el, forca.el, dica);
  }
  return () => {
    const e = estilo();
    tamanho.mostrar(nivelDaLargura(caneta, e.largura));
    pressao.mostrar(e.pressao);
    forca.mostrar(firmeza());
    pintarAmostra(amostra, e);
    const guardada = favoritaNaMao() >= 0;
    estrela.classList.toggle("ativo", guardada);
    estrela.setAttribute("aria-pressed", String(guardada));
    estrela.disabled = !guardada && !cabeFavorita();
    estrela.title = estrela.disabled
      ? t("cadernos.favoritasCheias", { n: FAVORITAS_MAX })
      : t(guardada ? "cadernos.tirarFavorita" : "cadernos.guardarFavorita");
    estrela.setAttribute("aria-label", estrela.title);
  };
}

let fechar: (() => void) | null = null;

export const fecharOpcoes = () => fechar?.();
export const opcoesAbertas = () => fechar !== null;

/** Abre as opções da ferramenta na mão, logo abaixo de `ancora` e dentro de `area`. */
export function abrirOpcoes(ancora: HTMLElement, area: HTMLElement, modo: Modo, aoFechar: () => void): void {
  fecharOpcoes();
  const f = ferramenta();
  const el = document.createElement("div");
  el.className = "opcoes";
  el.setAttribute("role", "dialog");
  const nome = document.createElement("strong");
  nome.textContent = t(`commands.cadernos.ferramenta.${f}`);
  el.setAttribute("aria-label", nome.textContent);
  const cabeca = document.createElement("div");
  cabeca.className = "opcoes-cabeca";
  cabeca.append(nome);
  el.append(cabeca);
  const atualizar = montar(el, cabeca, f);
  atualizar();
  area.append(el);

  const [r, a] = [ancora.getBoundingClientRect(), area.getBoundingClientRect()];
  // ao lado da barra se ela está numa lateral; abaixo do botão ou, no pé da tela, acima dele
  const onde = posicionarPainel(
    { esquerda: r.left - a.left, topo: r.top - a.top, largura: r.width, altura: r.height },
    { largura: el.offsetWidth, altura: el.offsetHeight },
    { largura: a.width, altura: a.height },
    modo,
  );
  el.style.left = `${onde.x}px`;
  el.style.top = `${onde.y}px`;

  const parar = aoMudarFerramenta(() => {
    if (ferramenta() === f) atualizar();
    else fecharOpcoes();
  });
  // a cor se escolhe na barra, com o painel aberto; escrever na folha fecha, e o traço já sai
  const fora = (e: Event) => {
    const alvo = e.target as Element;
    if (!el.contains(alvo) && !alvo.closest?.(".barra")) fecharOpcoes();
  };
  const tecla = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    fecharOpcoes();
  };
  document.addEventListener("pointerdown", fora, true);
  document.addEventListener("keydown", tecla, true);
  fechar = () => {
    fechar = null;
    parar();
    document.removeEventListener("pointerdown", fora, true);
    document.removeEventListener("keydown", tecla, true);
    el.remove();
    aoFechar();
  };
}
