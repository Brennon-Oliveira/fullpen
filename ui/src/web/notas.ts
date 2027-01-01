import { excluir, listar, type Resumo, renomear } from "./armazem";

/** O endereço de uma nota: `…/app/#<id>`. Sem o `#`, é uma nota nova. */
export const enderecoDe = (id?: string) => `${location.pathname}${location.search}${id ? `#${id}` : ""}`;

const quando = (ms: number) =>
  new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Os botões do canto ("Nova nota", "Notas") e a lista. */
export function montarNotas(raiz: HTMLElement, atual: () => string, aoRenomear: (titulo: string) => void) {
  const canto = document.createElement("div");
  canto.className = "web-canto";
  const nova = document.createElement("a");
  nova.className = "web-botao primario";
  nova.href = enderecoDe();
  nova.textContent = "Nova nota";
  nova.title = "Começar uma nota em branco";
  const botaoLista = document.createElement("button");
  botaoLista.type = "button";
  botaoLista.className = "web-botao";
  botaoLista.textContent = "Notas";
  // o instalador mora no site; a versão web é a porta de entrada, não o destino
  const instalar = document.createElement("a");
  instalar.className = "web-botao";
  instalar.href = "https://fullpen.branaos.com.br/#v-baixar";
  instalar.target = "_blank";
  instalar.rel = "noopener";
  instalar.textContent = "Instale o FullPen";
  instalar.title = "Baixar o app para Windows, no site do FullPen";
  canto.append(nova, botaoLista, instalar);

  const painel = document.createElement("aside");
  painel.className = "web-lista";
  painel.hidden = true;
  painel.setAttribute("aria-label", "Notas");
  raiz.append(canto, painel);

  async function desenhar(): Promise<void> {
    const notas = await listar();
    const itens = notas.map((n) => item(n));
    const vazio = document.createElement("p");
    vazio.className = "muted";
    vazio.textContent = "Nenhuma nota guardada ainda. O que você escrever fica aqui.";
    painel.replaceChildren(...(itens.length ? itens : [vazio]));
  }

  function item(n: Resumo): HTMLElement {
    const el = document.createElement("div");
    el.className = "web-nota";
    el.classList.toggle("atual", n.id === atual());
    const abrir = document.createElement("a");
    abrir.className = "web-nota-abrir";
    abrir.href = enderecoDe(n.id);
    if (n.miniatura) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = URL.createObjectURL(n.miniatura);
      img.addEventListener("load", () => URL.revokeObjectURL(img.src));
      abrir.append(img);
    }
    const texto = document.createElement("span");
    const nome = document.createElement("strong");
    nome.textContent = n.titulo || "Sem título";
    const data = document.createElement("small");
    data.textContent = quando(n.alteradoEm);
    texto.append(nome, data);
    abrir.append(texto);
    const acoes = document.createElement("div");
    acoes.className = "web-nota-acoes";
    const ren = document.createElement("button");
    ren.type = "button";
    ren.textContent = "Renomear";
    ren.addEventListener("click", () => {
      const campo = document.createElement("input");
      campo.value = n.titulo;
      campo.placeholder = "Sem título";
      campo.className = "web-nota-campo";
      nome.replaceWith(campo);
      campo.focus();
      campo.select();
      const fim = async (salvar: boolean) => {
        const titulo = campo.value.trim();
        if (salvar && titulo !== n.titulo) {
          await renomear(n.id, titulo);
          if (n.id === atual()) aoRenomear(titulo);
        }
        void desenhar();
      };
      campo.addEventListener("keydown", (e) => {
        if (e.key === "Enter") void fim(true);
        if (e.key === "Escape") void fim(false);
      });
      campo.addEventListener("blur", () => void fim(true));
    });
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "Excluir";
    del.addEventListener("click", async () => {
      if (!confirm(`Excluir "${n.titulo || "Sem título"}"? Não dá para desfazer.`)) return;
      await excluir(n.id);
      if (n.id === atual()) location.assign(enderecoDe());
      else void desenhar();
    });
    acoes.append(ren, del);
    el.append(abrir, acoes);
    return el;
  }

  botaoLista.addEventListener("click", () => {
    painel.hidden = !painel.hidden;
    if (!painel.hidden) void desenhar();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !painel.hidden) painel.hidden = true;
  });
  document.addEventListener("pointerdown", (e) => {
    if (!painel.hidden && !painel.contains(e.target as Node) && !canto.contains(e.target as Node)) painel.hidden = true;
  });
  return { atualizar: () => (painel.hidden ? undefined : desenhar()) };
}
