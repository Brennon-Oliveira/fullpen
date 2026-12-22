/**
 * Quem tem algo a gravar se registra aqui; quem vai encerrar o app (fechar a janela, instalar uma
 * atualização) espera por todos antes de seguir.
 */
type Gravacao = () => Promise<void>;

const pendentes = new Set<Gravacao>();

/** Devolve a função que desfaz o registro. */
export function registrarGravacao(fn: Gravacao): () => void {
  pendentes.add(fn);
  return () => pendentes.delete(fn);
}

/** Grava tudo. Rejeita se alguém falhar, depois de todos terem tentado. */
export async function gravarTudo(): Promise<void> {
  const r = await Promise.allSettled([...pendentes].map((fn) => fn()));
  const falha = r.find((x) => x.status === "rejected");
  if (falha) throw falha.reason;
}
