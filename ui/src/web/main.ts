import "../style.css";
import "./web.css";
import type { Caderno, CorPapel, Papel } from "../api";
import { Documento } from "../cadernos/documento";
import { Editor, type Sessao } from "../cadernos/editor";
import { alternarApagaInteiro, apagaInteiro } from "../cadernos/ferramentas";
import { readSetting, writeSetting } from "../prefs";
import { initTheme } from "../theme";
import { guardar, ler, migrarLegado } from "./armazem";
import { montarBarra } from "./barra";
import { desenhar, type Folha } from "./exportar";
import { enderecoDe, montarNotas } from "./notas";

/** Espera o usuário parar de escrever antes de guardar. */
const PAUSA_MS = 700;
const MINIATURA = 240;

/** A miniatura da lista: a folha enquadrada, com 240 px no maior lado. */
async function miniatura(f: Folha): Promise<Blob | null> {
  const c = desenhar(f);
  if (!c) return null;
  const k = MINIATURA / Math.max(c.width, c.height);
  const p = document.createElement("canvas");
  p.width = Math.max(1, Math.round(c.width * k));
  p.height = Math.max(1, Math.round(c.height * k));
  p.getContext("2d")?.drawImage(c, 0, 0, p.width, p.height);
  return new Promise((ok) => p.toBlob(ok, "image/webp", 0.8));
}

async function subir(): Promise<void> {
  initTheme();
  // na web a borracha começa apagando o traço inteiro (no app, só o trecho); depois vale a escolha da pessoa
  if (!readSetting("web.borrachaInicial", false)) {
    if (!apagaInteiro()) alternarApagaInteiro();
    writeSetting("web.borrachaInicial", true);
  }
  const raiz = document.getElementById("app");
  if (!raiz) throw new Error("Falta o elemento #app em web.html");

  await migrarLegado();
  // o endereço puro é uma nota nova; `#<id>` é uma nota: F5 volta a ela
  let id = decodeURIComponent(location.hash.slice(1));
  const nova = !id;
  if (nova) {
    id = crypto.randomUUID();
    history.replaceState(null, "", enderecoDe(id));
  }
  window.addEventListener("hashchange", () => location.reload());

  const antes = nova ? null : await ler(id);
  const agora = Date.now();
  const caderno: Caderno = {
    id,
    titulo: antes?.titulo ?? "",
    criadoEm: antes?.criadoEm ?? agora,
    alteradoEm: antes?.alteradoEm ?? agora,
    papel: (antes?.papel as Papel) ?? "pontilhado",
    tipo: "infinita",
    cor: (antes?.cor as CorPapel) ?? "tema",
  };
  document.title = caderno.titulo ? `${caderno.titulo} · Fullpen` : "Fullpen na web";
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

  const folha = (): Folha => ({
    tracos: [...doc.tracos.values()],
    textos: doc.textosParaGravar(),
    papel: sessao.caderno.papel,
    cor: sessao.caderno.cor,
    titulo: sessao.caderno.titulo,
    criadoEm: sessao.caderno.criadoEm,
    escuro: editor.escuro,
  });
  const notas = montarNotas(
    raiz,
    () => id,
    (titulo) => {
      sessao.caderno = { ...sessao.caderno, titulo };
      document.title = titulo ? `${titulo} · Fullpen` : "Fullpen na web";
    },
  );

  let existe = !nova && antes !== null;
  const gravarJa = async () => {
    const f = folha();
    // nota em branco que nunca teve nada não vai para a lista
    if (!existe && f.tracos.length + f.textos.length === 0) return;
    existe = true;
    sessao.caderno = { ...sessao.caderno, alteradoEm: Date.now() };
    await guardar(
      {
        id,
        titulo: sessao.caderno.titulo,
        criadoEm: sessao.caderno.criadoEm,
        alteradoEm: sessao.caderno.alteradoEm,
        papel: f.papel,
        cor: f.cor,
        tracos: [...f.tracos],
        textos: [...f.textos],
      },
      await miniatura(f),
    );
    void notas.atualizar();
  };
  let relogio = 0;
  const gravar = () => {
    clearTimeout(relogio);
    relogio = window.setTimeout(() => void gravarJa(), PAUSA_MS);
  };
  doc.aoMudar(gravar);

  editor.abrir(sessao);
  barra = montarBarra(raiz, editor, sessao, gravar, folha);
  barra.atualizar();
  window.addEventListener("pagehide", () => {
    editor.guardar();
    void gravarJa();
  });
}

void subir();
