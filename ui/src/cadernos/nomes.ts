import type { Caderno } from "../api";
import { t } from "../texto";

export const nomeDe = (c: Pick<Caderno, "titulo">) => c.titulo || t("cadernos.semTitulo");

const dia = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric" });
const hora = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Hoje mostra a hora; outro dia, a data. */
export function quando(ms: number, agora = Date.now()): string {
  const [a, b] = [new Date(ms), new Date(agora)];
  return a.toDateString() === b.toDateString() ? hora.format(a) : dia.format(a);
}
