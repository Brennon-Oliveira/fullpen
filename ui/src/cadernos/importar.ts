import type { Fora } from "../api";
import { t } from "../texto";

/** Os tipos que `caderno_importar` entende. Sem DOM. */
export const importavel = (caminho: string) => /\.(pdf|sdocx|fullpen)$/i.test(caminho);

export const nomeDoArquivo = (caminho: string) => caminho.split(/[\\/]/).pop() ?? caminho;

const lista = new Intl.ListFormat("pt-BR", { type: "conjunction" });

/** A frase do que a importação não trouxe, ou vazio se veio tudo. */
export function oQueFicouDeFora(f: Fora): string {
  const partes: [string, number][] = [
    ["foraObjetos", f.objetos],
    ["foraTracos", f.tracos],
    ["foraFolhas", f.folhas],
    ["foraPdfs", f.pdfs],
    ["foraModelos", f.modelos],
  ];
  return lista.format(partes.filter(([, n]) => n > 0).map(([chave, n]) => t(`cadernos.${chave}`, { n })));
}
