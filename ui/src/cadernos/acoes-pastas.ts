import { api, type Caderno, type Pasta, type Pastas } from "../api";
import { abrirDialogo } from "../dialogo";
import type { MenuItem } from "../popup";
import { t } from "../texto";
import { caminhoEmTexto, destinos, pastaDe } from "./pastas";
import { pedirNome } from "./pedir-nome";

/** O mesmo de `NOME_MAX` em `crates/core/src/pastas.rs`. */
const NOME_MAX = 100;

/** O que se faz com as pastas. `fazer` roda o pedido, mostra a falha e atualiza a biblioteca. */
export class AcoesPastas {
  constructor(private readonly fazer: (pedido: Promise<unknown>) => void) {}

  criar(mae: string | null): void {
    pedirNome(t("cadernos.novaPasta"), { max: NOME_MAX }, (nome) => this.fazer(api.pastaCriar(nome, mae)));
  }

  private renomear(p: Pasta): void {
    pedirNome(t("cadernos.renomearPasta"), { valor: p.nome, max: NOME_MAX }, (nome) =>
      this.fazer(api.pastaRenomear(p.id, nome)),
    );
  }

  private excluir(p: Pasta): void {
    const aviso = document.createElement("p");
    aviso.className = "muted";
    aviso.textContent = t("cadernos.excluirPastaDica");
    abrirDialogo(
      t("cadernos.excluirPasta", { nome: p.nome }),
      [aviso],
      [
        { texto: t("cadernos.cancelar") },
        {
          texto: t("cadernos.excluir"),
          principal: true,
          aoClicar: () => this.fazer(api.pastaExcluir(p.id)),
        },
      ],
    );
  }

  private mover(ps: Pastas, atual: string | null, fora: string | null, para: (id: string | null) => void): MenuItem {
    const item = (id: string | null, label: string): MenuItem => ({
      label,
      checked: id === atual,
      disabled: id === atual,
      action: () => para(id),
    });
    return {
      label: t("cadernos.moverPara"),
      submenu: [
        item(null, t("cadernos.titulo")),
        ...destinos(ps, fora).map((d) => item(d.id, caminhoEmTexto(ps, d.id))),
      ],
    };
  }

  moverCaderno(ps: Pastas, c: Caderno): MenuItem {
    return this.mover(ps, pastaDe(ps, c.id), null, (id) => this.fazer(api.cadernoGuardar(c.id, id)));
  }

  menuDaPasta(ps: Pastas, p: Pasta): MenuItem[] {
    return [
      { label: t("cadernos.renomear"), action: () => this.renomear(p) },
      this.mover(ps, p.mae ?? null, p.id, (id) => this.fazer(api.pastaMover(p.id, id))),
      { label: t("cadernos.excluir"), action: () => this.excluir(p) },
    ];
  }
}
