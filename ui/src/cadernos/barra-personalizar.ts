import { getCommand } from "../commands";
import { abrirDialogo } from "../dialogo";
import { t } from "../texto";
import { alternarItem, ITENS_FIXOS, itemDeFerramenta, type Layout, MODOS, type Modo } from "./barra-layout";
import { FERRAMENTAS } from "./ferramentas";

/** O que o diálogo precisa da barra. */
export interface AlvoPersonalizar {
  layout(): Layout;
  /** Aplica e grava o layout novo. */
  mudar(l: Layout): void;
  restaurar(): void;
}

const rotuloFerramenta = (f: string) => getCommand(`ferramenta.${f}`)?.label() ?? f;

function campo(
  tipo: "radio" | "checkbox",
  nome: string,
  texto: string,
  marcado: boolean,
  aoMudar: (m: boolean) => void,
) {
  const l = document.createElement("label");
  l.className = "barra-opcao";
  const i = document.createElement("input");
  i.type = tipo;
  i.name = nome;
  i.checked = marcado;
  i.addEventListener("change", () => aoMudar(i.checked));
  const s = document.createElement("span");
  s.textContent = texto;
  l.append(i, s);
  return { el: l, input: i };
}

/** Diálogo "Personalizar a barra": posição e itens. Cada escolha vale na hora. */
export function abrirPersonalizar(alvo: AlvoPersonalizar): void {
  const corpo = document.createElement("div");
  corpo.className = "barra-personalizar";
  const secao = (titulo: string) => {
    const h = document.createElement("h3");
    h.textContent = titulo;
    const g = document.createElement("div");
    g.className = "barra-grupo";
    corpo.append(h, g);
    return g;
  };

  const posicao = secao(t("cadernos.barra.posicao"));
  const radios = new Map<Modo, HTMLInputElement>();
  for (const m of MODOS) {
    const c = campo("radio", "barra-modo", t(`cadernos.barra.modo.${m}`), alvo.layout().modo === m, (marcado) => {
      if (marcado) alvo.mudar({ ...alvo.layout(), modo: m });
    });
    radios.set(m, c.input);
    posicao.append(c.el);
  }

  const itens = secao(t("cadernos.barra.itens"));
  const caixas = new Map<string, HTMLInputElement>();
  const ids = [
    ...FERRAMENTAS.map((f) => ({ id: itemDeFerramenta(f), texto: rotuloFerramenta(f) })),
    ...ITENS_FIXOS.map((id) => ({ id, texto: t(`cadernos.barra.item.${id}`) })),
  ];
  for (const { id, texto } of ids) {
    const c = campo("checkbox", "barra-item", texto, !alvo.layout().ocultos.includes(id), (visivel) => {
      const l = alvo.layout();
      alvo.mudar({ ...l, ocultos: alternarItem(l.ocultos, id, visivel) });
    });
    caixas.set(id, c.input);
    itens.append(c.el);
  }

  const sincronizar = () => {
    const l = alvo.layout();
    for (const [m, i] of radios) i.checked = l.modo === m;
    for (const [id, i] of caixas) i.checked = !l.ocultos.includes(id);
  };
  abrirDialogo(
    t("cadernos.barra.titulo"),
    [corpo],
    [
      {
        texto: t("cadernos.barra.restaurar"),
        aoClicar: () => {
          alvo.restaurar();
          sincronizar();
          return false;
        },
      },
      { texto: t("cadernos.barra.pronto"), principal: true },
    ],
  );
}
