import { api } from "../api";
import { registrarGravacao } from "../gravacoes";
import { Documento } from "./documento";
import type { Sessao } from "./editor";
import { Gravador, GravadorInteiro } from "./gravador";
import { codificarLote, decodificarTracos, idParaBytes } from "./traco";

/** Um caderno aberto numa aba desta janela: os traços na memória e o caminho deles até o disco. */
export interface SessaoAberta extends Sessao {
  gravador: Gravador;
  /** As folhas do caderno mudaram: grava a lista. */
  gravarFolhas(): Promise<void>;
  /** Grava já o que falta, folhas e tinta. Rejeita se não conseguir. */
  gravar(): Promise<void>;
  /** A miniatura da biblioteca não mostra mais o que há aqui. */
  miniaturaVelha: boolean;
  encerrar(): void;
}

export async function abrirSessao(id: string, aoFalhar: (err: unknown) => void): Promise<SessaoAberta> {
  const [caderno, tinta, digitados] = await Promise.all([api.cadernoLer(id), api.tintaLer(id), api.textosLer(id)]);
  const doc = new Documento(decodificarTracos(tinta), digitados);
  const textos = new GravadorInteiro(() => api.textosGravar(id, doc.textosParaGravar()), aoFalhar);
  const gravador = new Gravador((gravar, remover) => api.tintaGravar(codificarLote(id, gravar, remover)), aoFalhar);
  let folhas: Promise<unknown> = Promise.resolve();
  let folhasVelhas = false;
  /** Um pedido por vez, sempre com a lista de agora: fora de ordem, o antigo desfaria o novo. */
  const enviarFolhas = () => {
    const vez = folhas.then(async () => {
      if (!folhasVelhas) return;
      // o que mudou de folha vai antes; se falhar, os gravadores tentam de novo sozinhos
      await Promise.allSettled([gravador.gravar(), textos.gravar()]);
      folhasVelhas = false;
      try {
        await api.cadernoFolhas(id, s.caderno.paginas ?? []);
      } catch (err) {
        folhasVelhas = true;
        throw err;
      }
    });
    folhas = vez.catch(() => {});
    return vez;
  };
  const gravar = async () => {
    await enviarFolhas();
    const r = await Promise.allSettled([textos.gravar(), gravador.gravar()]);
    for (const x of r) if (x.status === "rejected") throw x.reason;
  };
  const s: SessaoAberta = {
    gravarFolhas: () => {
      folhasVelhas = true;
      return enviarFolhas();
    },
    gravar,
    caderno,
    doc,
    camera: null,
    gravador,
    // sem vista guardada é a primeira visita: um caderno importado ainda não tem miniatura
    miniaturaVelha: doc.tracos.size + doc.textos.size === 0 || !caderno.vista,
    buscarBloco: ({ pagina, x, y, largura, altura, larguraPx, alturaPx }) => {
      const fonte = s.caderno.paginas?.[pagina]?.fonte ?? { arquivo: 0, pagina };
      return api.pdfBloco(id, fonte.arquivo, fonte.pagina, { x, y, largura, altura, larguraPx, alturaPx });
    },
    encerrar: registrarGravacao(gravar),
  };
  doc.aoMudar((m) => {
    s.miniaturaVelha = true;
    gravador.mudou(m);
    if (m.textos) textos.mudou();
  });
  return s;
}

export async function gravarMiniatura(id: string, imagem: Uint8Array): Promise<void> {
  const corpo = new Uint8Array(16 + imagem.length);
  idParaBytes(id, corpo);
  corpo.set(imagem, 16);
  await api.miniaturaGravar(corpo);
}
