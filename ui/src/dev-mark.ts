/**
 * Marca o build de desenvolvimento para nunca ser confundido com o app instalado: faixa no topo, selo
 * "DEV" e sufixo no título. Quem trocar `document.title` ou o título da janela depois do boot deve
 * manter o sufixo. Repetir é inofensivo.
 */
export function markDevBuild(doc: Document = document): void {
  if (doc.body.classList.contains("devbuild")) return;
  doc.body.classList.add("devbuild");
  const tag = doc.createElement("div");
  tag.className = "devtag";
  tag.textContent = "DEV";
  doc.body.append(tag);
  doc.title = `${doc.title} DEV`;
}
