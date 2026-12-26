/**
 * Plataforma: o mesmo código de interface roda no computador e no celular (Tauri 2, Android).
 * No celular o `body` ganha a classe `movel`, que o CSS e alguns módulos consultam. A decisão é
 * pelo `userAgent` do WebView; a largura da tela sozinha não serve (uma janela estreita no
 * computador continua sendo o computador, com mouse, atalhos e várias janelas).
 */
export function ehMovel(ua: string = navigator.userAgent): boolean {
  return /Android|iPhone|iPad|iPod/i.test(ua);
}

/** Marca o `body` com `movel` (idempotente). Devolve se é celular. */
export function marcarPlataforma(doc: Document = document, ua?: string): boolean {
  const movel = ehMovel(ua);
  doc.body.classList.toggle("movel", movel);
  return movel;
}

/** Atalho para o resto do código; lê a marca do `body`, então segue o que `marcarPlataforma` decidiu. */
export const naMovel = (): boolean => document.body.classList.contains("movel");
