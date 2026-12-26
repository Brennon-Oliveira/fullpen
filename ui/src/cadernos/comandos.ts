import type { CorPapel, Papel } from "../api";
import { type CommandDef, defineCommand } from "../commands";
import { t } from "../texto";
import { alternarDiagnostico, diagnosticoLigado } from "./diagnostico-caneta";
import {
  ajeitaFormas,
  alternarApagaInteiro,
  alternarDedo,
  alternarFavorita,
  alternarFormas,
  alternarSoCaneta,
  apagaInteiro,
  cabeFavorita,
  dedoEscreve,
  ehCaneta,
  escolher,
  FERRAMENTAS,
  favoritaNaMao,
  ferramenta,
  seleciona,
  soCaneta,
  temOpcoes,
} from "./ferramentas";
import { NADA } from "./selecao";
import type { Tela } from "./tela";

export const PAPEIS: readonly Papel[] = ["pontilhado", "pautado", "quadriculado", "liso"];
export const CORES_PAPEL: readonly CorPapel[] = ["branca", "escura", "tema"];

/** Num campo de texto, Ctrl + Z e companhia são do campo; com um diálogo aberto, a folha não reage. */
const livre = () =>
  !document.querySelector("dialog[open]") && !document.activeElement?.matches("input:not([type=color]), textarea");
/** Estes campos convivem com a folha: as ferramentas seguem ligadas enquanto eles têm o foco. */
const campoDaFolha = () => document.activeElement?.closest(".localizar, .opcoes, .digitando") != null;

/** `tela` é função: os comandos são registrados antes de a tela existir. */
export function registerCadernosCommands(tela: () => Tela | null): void {
  const def = (id: string, chave: string, run: (x: Tela) => unknown, resto: Partial<CommandDef> = {}) =>
    defineCommand({
      id,
      label: () => t(`commands.cadernos.${chave}`),
      when: () => tela() !== null,
      ...resto,
      run: async () => {
        const x = tela();
        if (x) await run(x);
      },
    });
  /** `doCampo`: o atalho também serve ao campo de texto, e nele o campo tem a vez. */
  const naFolha = (cond: (x: Tela) => boolean = () => true, doCampo = false) => ({
    when: () => {
      const x = tela();
      return x?.aberto === true && (livre() || (!doCampo && campoDaFolha())) && cond(x);
    },
  });

  def("caderno.novo", "novo", (x) => x.novo(), { shortcut: "Mod+N" });
  def("caderno.importar", "importar", (x) => x.escolherArquivos(), { shortcut: "Mod+O" });
  def("caderno.renomear", "renomear", (x) => x.renomearAtual(), { shortcut: "F2", ...naFolha() });
  def("pasta.nova", "novaPasta", (x) => x.novaPasta(), {
    when: () => tela()?.naBiblioteca === true && !document.querySelector("dialog[open]"),
  });
  def("caderno.exportar-pdf", "exportarPdf", (x) => x.exportar("pdf"), { shortcut: "Mod+E", ...naFolha() });
  def("caderno.exportar-imagem", "exportarImagem", (x) => x.exportar("png"), naFolha());
  def("janela.nova", "novaJanela", (x) => x.novoEmOutraJanela(), { shortcut: "Mod+Shift+N" });
  def("aba.mover", "moverJanela", (x) => x.moverAtual(), naFolha());
  def("aba.fechar", "fechar", (x) => x.fecharAtual(), { shortcut: "Mod+W", ...naFolha() });
  def("aba.proxima", "proxima", (x) => x.proxima(), { shortcut: "Mod+Tab" });
  def("aba.biblioteca", "biblioteca", (x) => x.ativar(null), { shortcut: "Mod+B" });

  // com um campo em foco também vale: Ctrl + F volta para o da procura
  def("caderno.procurar", "procurar", (x) => x.procurar(), {
    shortcut: "Mod+F",
    when: () => tela() !== null && !document.querySelector("dialog[open]"),
  });
  const procurando = { when: () => tela()?.localizar.aberto === true };
  def("folha.achar-proximo", "acharProximo", (x) => x.localizar.andar(1), { shortcut: "F3", ...procurando });
  def("folha.achar-anterior", "acharAnterior", (x) => x.localizar.andar(-1), { shortcut: "Shift+F3", ...procurando });

  def("folha.desfazer", "desfazer", (x) => x.doc?.desfazer(), {
    shortcut: "Mod+Z",
    ...naFolha((x) => x.doc?.podeDesfazer === true, true),
  });
  def("folha.refazer", "refazer", (x) => x.doc?.refazer(), {
    shortcut: "Mod+Y",
    ...naFolha((x) => x.doc?.podeRefazer === true, true),
  });
  const comEscrita = naFolha((x) => x.editor.idsDaSelecao.length > 0);
  const comSelecao = naFolha((x) => x.editor.temSelecao);
  def(
    "folha.selecionar-tudo",
    "selecionarTudo",
    (x) => {
      if (!seleciona(ferramenta())) escolher("cursor");
      x.editor.selecionarTudo();
    },
    { shortcut: "Mod+A", ...naFolha(undefined, true) },
  );
  def("folha.duplicar", "duplicar", (x) => x.editor.duplicarSelecao(), { shortcut: "Mod+D", ...comSelecao });
  def("folha.converter", "converter", (x) => x.converterSelecao(), { shortcut: "Mod+T", ...comEscrita });
  def("folha.apagar", "apagar", (x) => x.editor.apagarSelecao(), { shortcut: "Delete", ...comSelecao });
  def("folha.desselecionar", "desselecionar", (x) => x.editor.selecionar(NADA), { shortcut: "Escape", ...comSelecao });

  FERRAMENTAS.forEach((f, i) => {
    def(`ferramenta.${f}`, `ferramenta.${f}`, () => escolher(f), {
      shortcut: f === "cursor" ? "V" : String(i),
      checked: () => ferramenta() === f,
      ...naFolha(),
    });
  });
  for (const p of PAPEIS)
    def(`papel.${p}`, `papel.${p}`, (x) => x.definirPapel(p), {
      checked: () => tela()?.papel === p,
      // sobre um PDF o papel é o da página
      ...naFolha((x) => x.papel !== null),
    });
  for (const c of CORES_PAPEL)
    def(`cor-papel.${c}`, `corPapel.${c}`, (x) => x.definirCorDoPapel(c), {
      checked: () => tela()?.corDoPapel === c,
      ...naFolha((x) => x.corDoPapel !== null),
    });
  const comFolhas = naFolha((x) => x.editor.temFolhas);
  def("folha.lateral", "lateral", (x) => x.alternarLateral(), {
    shortcut: "Mod+L",
    checked: () => tela()?.editor.lateral === true,
    ...comFolhas,
  });
  def("folha.anterior", "folhaAnterior", (x) => x.editor.passarFolha(-1), { shortcut: "PageUp", ...comFolhas });
  def("folha.proxima", "folhaProxima", (x) => x.editor.passarFolha(1), { shortcut: "PageDown", ...comFolhas });
  def("folha.acrescentar", "acrescentarFolha", (x) => x.editor.acrescentarFolha(), comFolhas);
  def(
    "folha.excluir",
    "excluirFolha",
    (x) => x.excluirFolha(),
    naFolha((x) => (x.editor.posicao?.total ?? 0) > 1),
  );
  def("barra.personalizar", "personalizarBarra", (x) => x.personalizarBarra());
  def("folha.dedo", "dedo", alternarDedo, { checked: dedoEscreve });
  def("folha.so-caneta", "soCaneta", alternarSoCaneta, { checked: soCaneta });
  def("folha.diagnostico-caneta", "diagnosticoCaneta", alternarDiagnostico, { checked: diagnosticoLigado });
  def("folha.apaga-inteiro", "apagaInteiro", alternarApagaInteiro, { checked: apagaInteiro });
  def("folha.opcoes", "opcoesFerramenta", (x) => x.opcoesDaFerramenta(), {
    ...naFolha(() => temOpcoes(ferramenta())),
  });
  def("folha.favoritar", "favoritar", alternarFavorita, {
    checked: () => favoritaNaMao() >= 0,
    ...naFolha(() => favoritaNaMao() >= 0 || (cabeFavorita() && ehCaneta(ferramenta()))),
  });
  def("folha.formas", "formas", alternarFormas, { checked: ajeitaFormas });
  def("folha.zoom-mais", "aproximar", (x) => x.editor.zoomNoCentro(1.25), naFolha());
  def("folha.zoom-menos", "afastar", (x) => x.editor.zoomNoCentro(0.8), naFolha());
  def("folha.zoom-real", "tamanhoReal", (x) => x.editor.zoomEm(1), { shortcut: "0", ...naFolha() });
  def("folha.tudo", "verTudo", (x) => x.editor.verTudo(), { shortcut: "Home", ...naFolha() });
}
