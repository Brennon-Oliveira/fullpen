import { listen } from "@tauri-apps/api/event";
import { api, type UpdateInfo } from "./api";
import { defineCommand } from "./commands";
import { abrirDialogo } from "./dialogo";
import { gravarTudo } from "./gravacoes";
import { errorMessage, t } from "./texto";
import { showToast } from "./toast";

/**
 * As notas de versão são markdown escrito por nós: títulos, itens e parágrafos bastam. Tudo entra
 * por `textContent`, então nada no texto vira HTML.
 */
export function notasParaDom(markdown: string): Node[] {
  const out: Node[] = [];
  let lista: HTMLUListElement | null = null;
  for (const linha of markdown.split("\n")) {
    const l = linha.trim();
    const item = /^[-*]\s+(.*)$/.exec(l);
    if (item) {
      if (!lista) {
        lista = document.createElement("ul");
        out.push(lista);
      }
      const li = document.createElement("li");
      li.textContent = item[1] ?? "";
      lista.append(li);
      continue;
    }
    lista = null;
    if (!l) continue;
    const titulo = /^#+\s+(.*)$/.exec(l);
    const el = document.createElement(titulo ? "h3" : "p");
    el.textContent = titulo?.[1] ?? l;
    out.push(el);
  }
  return out;
}

async function baixarEInstalar(): Promise<void> {
  const barra = document.createElement("progress");
  const d = abrirDialogo(t("atualizacao.baixando"), [barra], []);
  // sem botão e sem Esc: o download segue até o fim ou até falhar
  d.el.addEventListener("cancel", (e) => e.preventDefault());
  const parar = await listen<{ downloaded: number; total: number | null }>("update-progress", ({ payload }) => {
    if (!payload.total) return;
    barra.max = payload.total;
    barra.value = payload.downloaded;
  });
  try {
    await api.downloadUpdate();
    await gravarTudo(); // `installUpdate` encerra o app: nada pode ficar só na memória
    await api.installUpdate();
  } catch (err) {
    showToast(errorMessage(err), "error");
  } finally {
    parar();
    d.fechar();
  }
}

type MostrarAviso = (texto: string | null, dica: string, aoClicar: () => void) => void;
let botaoAviso: MostrarAviso | null = null;

/** Liga o botão da barra de menus: a procura automática avisa por ele, sem abrir diálogo. */
export function ligarAvisoAtualizacao(mostrar: MostrarAviso): void {
  botaoAviso = mostrar;
}

function mostrarDisponivel(nova: UpdateInfo): void {
  abrirDialogo(t("atualizacao.disponivel", { versao: nova.version }), notasParaDom(nova.notes ?? ""), [
    { texto: t("atualizacao.depois") },
    { texto: t("atualizacao.instalar"), principal: true, aoClicar: () => void baixarEInstalar() },
  ]);
}

/**
 * `avisar`: a pessoa pediu, então o diálogo abre direto e "já está em dia" e falhas também
 * aparecem. Na procura automática só surge o botão na barra: ela decide quando ver.
 */
export async function procurarAtualizacao(avisar: boolean): Promise<void> {
  try {
    const nova = await api.checkUpdate();
    if (!nova) {
      botaoAviso?.(null, "", () => {});
      if (avisar) showToast(t("atualizacao.emDia"));
      return;
    }
    if (!avisar && botaoAviso) {
      botaoAviso(t("atualizacao.botao", { versao: nova.version }), t("atualizacao.botaoDica"), () =>
        mostrarDisponivel(nova),
      );
      return;
    }
    mostrarDisponivel(nova);
  } catch (err) {
    if (avisar) showToast(errorMessage(err), "error");
  }
}

function mostrarNotas(titulo: string, markdown: string): void {
  abrirDialogo(titulo, notasParaDom(markdown), [{ texto: t("atualizacao.fechar"), principal: true }]);
}

export function registerAtualizacaoCommands(): void {
  defineCommand({
    id: "app.update",
    label: () => t("commands.atualizar"),
    run: () => procurarAtualizacao(true),
  });
  defineCommand({
    id: "app.changelog",
    label: () => t("commands.historico"),
    run: async () => mostrarNotas(t("commands.historico"), (await api.openChangelog()).markdown),
  });
}

/** Só na janela principal: a nota de quem acabou de atualizar e a procura, sem atrasar a abertura. */
export function iniciarAtualizacao(): void {
  void api
    .startupReleaseNotes()
    .then((n) => n && mostrarNotas(t("atualizacao.novidades", { versao: n.version }), n.markdown))
    .catch(() => {});
  setTimeout(() => void procurarAtualizacao(false), 5000);
}
