import { api, type SyncMudou, type SyncStatus } from "./api";
import { defineCommand } from "./commands";
import { listenHere, SYNC_ESTADO, SYNC_MUDOU } from "./events";
import { showMenu } from "./popup";
import { errorMessage, t } from "./texto";
import { showToast } from "./toast";

let atual: SyncStatus = { estado: "indisponivel" };
const ouvintes = new Set<() => void>();

export const statusAtual = (): SyncStatus => atual;

function definir(s: SyncStatus): void {
  atual = s;
  for (const f of ouvintes) f();
}

/** "há 3 min" sem biblioteca de datas: só o que o botão precisa. */
export function quando(ultima: number | null, agora: number): string {
  if (ultima === null) return t("sincronizacao.nunca");
  const min = Math.floor((agora - ultima) / 60000);
  if (min < 1) return t("sincronizacao.agoraMesmo");
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

/** O texto e a dica do botão da barra; `null` esconde (esta versão não tem o login do Google). */
export function rotulo(s: SyncStatus, agora = Date.now()): { texto: string; dica: string } | null {
  switch (s.estado) {
    case "indisponivel":
      return null;
    case "desligada":
      return { texto: t("sincronizacao.desligada"), dica: t("sincronizacao.dicaDesligada") };
    case "sem_login":
      return { texto: t("sincronizacao.semLogin"), dica: t("sincronizacao.dicaSemLogin") };
    case "ocioso":
      return {
        texto: t("sincronizacao.ocioso"),
        dica: t("sincronizacao.dicaOcioso", { quando: quando(s.ultima, agora) }),
      };
    case "sincronizando":
      return { texto: t("sincronizacao.sincronizando"), dica: t("sincronizacao.dicaSincronizando") };
    case "erro": {
      const chave = `sincronizacao.erros.${s.codigo}`;
      const msg = t(chave);
      return { texto: t("sincronizacao.erro"), dica: msg === chave ? t("sincronizacao.erros.interno") : msg };
    }
  }
}

const logado = (s: SyncStatus) => s.estado === "ocioso" || s.estado === "sincronizando" || s.estado === "erro";

async function entrar(): Promise<void> {
  showToast(t("sincronizacao.aguardando"));
  const s = await api.syncEntrar();
  definir(s);
  showToast(t("sincronizacao.conectado"));
}

async function sair(): Promise<void> {
  definir(await api.syncSair());
  showToast(t("sincronizacao.desconectado"));
}

export function registerSincronizacaoCommands(): void {
  defineCommand({
    id: "sincronizacao.entrar",
    label: () => t("commands.sincronizacao.entrar"),
    when: () => atual.estado === "desligada" || atual.estado === "sem_login",
    run: entrar,
  });
  defineCommand({
    id: "sincronizacao.agora",
    label: () => t("commands.sincronizacao.agora"),
    when: () => logado(atual),
    run: () => api.syncAgora(),
  });
  defineCommand({
    id: "sincronizacao.sair",
    label: () => t("commands.sincronizacao.sair"),
    when: () => logado(atual) || atual.estado === "sem_login",
    run: sair,
  });
}

/** O clique do botão: sem login entra; com login sincroniza. O resto fica no botão direito. */
export function cliqueDoBotao(): void {
  const erro = (e: unknown) => showToast(errorMessage(e), "error");
  if (atual.estado === "desligada" || atual.estado === "sem_login") void entrar().catch(erro);
  else if (atual.estado === "ocioso" || atual.estado === "erro") void api.syncAgora().catch(erro);
}

/** Botão da barra de ferramentas da biblioteca: sempre à vista quando o Drive existe. */
export function criarBotaoDaBiblioteca(): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "btn syncbtn-lib";
  b.addEventListener("click", cliqueDoBotao);
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    menuDoBotao(b);
  });
  const pintar = () => {
    const r = rotulo(atual);
    b.hidden = !r;
    b.textContent = r?.texto ?? "";
    b.title = r?.dica ?? "";
    b.classList.toggle("girando", atual.estado === "sincronizando");
  };
  ouvintes.add(pintar);
  pintar();
  return b;
}

/** Menu pequeno do botão: o que dá para fazer no estado de agora. */
export function menuDoBotao(botao: HTMLElement): void {
  const erro = (e: unknown) => showToast(errorMessage(e), "error");
  showMenu(botao, [
    ...(atual.estado === "desligada" || atual.estado === "sem_login"
      ? [{ label: t("sincronizacao.entrar"), action: () => void entrar().catch(erro) }]
      : []),
    ...(logado(atual)
      ? [
          { label: t("sincronizacao.agora"), action: () => void api.syncAgora().catch(erro) },
          "sep" as const,
          { label: t("sincronizacao.sair"), action: () => void sair().catch(erro) },
        ]
      : []),
  ]);
}

/**
 * Só na janela principal: acompanha o estado e avisa o botão. `aoMudar` refaz a biblioteca quando
 * uma rodada trouxe ou tirou cadernos.
 */
export async function ligarSincronizacao(
  setBotao: (texto: string | null, dica: string, aoClicar: (b: HTMLElement) => void) => void,
  aoMudar: () => void,
): Promise<void> {
  const pintar = () => {
    const r = rotulo(atual);
    setBotao(r?.texto ?? null, r?.dica ?? "", cliqueDoBotao);
  };
  ouvintes.add(pintar);
  await listenHere<SyncStatus>(SYNC_ESTADO, ({ payload }) => definir(payload));
  await listenHere<SyncMudou>(SYNC_MUDOU, ({ payload }) => {
    aoMudar();
    showToast(payload.conflitos > 0 ? t("sincronizacao.conflito") : t("sincronizacao.novidade"));
  });
  definir(await api.syncEstado().catch(() => ({ estado: "indisponivel" }) as SyncStatus));
}
