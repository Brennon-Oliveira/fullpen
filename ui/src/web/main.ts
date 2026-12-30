import "../style.css";
import "./web.css";
import type { Caderno, CorPapel, Papel } from "../api";
import { Documento } from "../cadernos/documento";
import { Editor, type Sessao } from "../cadernos/editor";
import { alternarApagaInteiro, apagaInteiro } from "../cadernos/ferramentas";
import { readSetting, writeSetting } from "../prefs";
import { initTheme } from "../theme";
import { guardar, ler } from "./armazem";
import { montarBarra } from "./barra";

/** Espera o usuário parar de escrever antes de guardar. */
const PAUSA_MS = 700;

async function subir(): Promise<void> {
  initTheme();
  // na web a borracha começa apagando o traço inteiro (no app, só o trecho); depois vale a escolha da pessoa
  if (!readSetting("web.borrachaInicial", false)) {
    if (!apagaInteiro()) alternarApagaInteiro();
    writeSetting("web.borrachaInicial", true);
  }
  const raiz = document.getElementById("app");
  if (!raiz) throw new Error("Falta o elemento #app em web.html");

  const antes = await ler();
  const agora = Date.now();
  const caderno: Caderno = {
    id: "web",
    titulo: "",
    criadoEm: agora,
    alteradoEm: agora,
    papel: (antes?.papel as Papel) ?? "pontilhado",
    tipo: "infinita",
    cor: (antes?.cor as CorPapel) ?? "tema",
  };
  const doc = new Documento(antes?.tracos ?? [], antes?.textos ?? []);
  const sessao: Sessao = {
    caderno,
    doc,
    camera: null,
    // sem PDF nesta versão: nenhuma folha pede bloco
    buscarBloco: () => Promise.reject(new Error("PDF não existe na versão web")),
  };

  let barra: ReturnType<typeof montarBarra> | null = null;
  const editor = new Editor({
    mudou: () => barra?.atualizar(),
    falhou: (err) => console.error(err),
    folhas: () => {},
  });
  raiz.append(editor.el);

  let relogio = 0;
  const gravar = () => {
    clearTimeout(relogio);
    relogio = window.setTimeout(() => {
      void guardar({
        tracos: [...doc.tracos.values()],
        textos: doc.textosParaGravar(),
        papel: sessao.caderno.papel,
        cor: sessao.caderno.cor,
      });
    }, PAUSA_MS);
  };
  doc.aoMudar(gravar);

  editor.abrir(sessao);
  barra = montarBarra(raiz, editor, sessao, gravar);
  barra.atualizar();
  window.addEventListener("pagehide", () => {
    editor.guardar();
    void guardar({
      tracos: [...doc.tracos.values()],
      textos: doc.textosParaGravar(),
      papel: sessao.caderno.papel,
      cor: sessao.caderno.cor,
    });
  });
}

void subir();
