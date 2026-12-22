import { api } from "../api";
import { registrarGravacao } from "../gravacoes";
import { Documento } from "./documento";
import type { Sessao } from "./editor";
import { Gravador } from "./gravador";
import { codificarLote, decodificarTracos, idParaBytes } from "./traco";

/** Um caderno aberto numa aba desta janela: os traços na memória e o caminho deles até o disco. */
export interface SessaoAberta extends Sessao {
  gravador: Gravador;
  /** A miniatura da biblioteca não mostra mais o que há aqui. */
  miniaturaVelha: boolean;
  encerrar(): void;
}

export async function abrirSessao(id: string, aoFalhar: (err: unknown) => void): Promise<SessaoAberta> {
  const [caderno, tinta] = await Promise.all([api.cadernoLer(id), api.tintaLer(id)]);
  const doc = new Documento(decodificarTracos(tinta));
  const gravador = new Gravador((gravar, remover) => api.tintaGravar(codificarLote(id, gravar, remover)), aoFalhar);
  const s: SessaoAberta = {
    caderno,
    doc,
    camera: null,
    gravador,
    miniaturaVelha: doc.tracos.size === 0,
    buscarBloco: ({ pagina, x, y, largura, altura, larguraPx, alturaPx }) => {
      const fonte = caderno.paginas?.[pagina]?.fonte ?? { arquivo: 0, pagina };
      return api.pdfBloco(id, fonte.arquivo, fonte.pagina, { x, y, largura, altura, larguraPx, alturaPx });
    },
    encerrar: registrarGravacao(() => gravador.gravar()),
  };
  doc.aoMudar((m) => {
    s.miniaturaVelha = true;
    gravador.mudou(m);
  });
  return s;
}

export async function gravarMiniatura(id: string, imagem: Uint8Array): Promise<void> {
  const corpo = new Uint8Array(16 + imagem.length);
  idParaBytes(id, corpo);
  corpo.set(imagem, 16);
  await api.miniaturaGravar(corpo);
}
