import type { Papel, TipoCaderno } from "../api";
import { abrirDialogo } from "../dialogo";
import { readSetting, writeSetting } from "../prefs";
import { t } from "../texto";

export interface Escolha {
  tipo: TipoCaderno;
  papel: Papel;
}

export const TIPOS: readonly TipoCaderno[] = ["folhas", "rolagem", "infinita"];
const PAPEIS: readonly Papel[] = ["pautado", "quadriculado", "pontilhado", "liso"];
const CHAVE = "cadernos.papelNovo";

/** 48 x 48: o papel e, em destaque, para onde ele continua. */
const DESENHOS: Record<TipoCaderno, [papel: string, seta: string]> = {
  folhas: ["M13 5h22v17H13zM13 26h22v17H13z", "M18 11h12M18 16h8M18 32h12M18 37h8"],
  rolagem: ["M13 44V5h22v39", "M24 14v22M18.5 30.5 24 36l5.5-5.5"],
  infinita: [
    "M5 15V5h10M33 5h10v10M43 33v10H33M15 43H5V33",
    "M24 13v22M13 24h22M20.5 16.5 24 13l3.5 3.5M20.5 31.5 24 35l3.5-3.5M16.5 20.5 13 24l3.5 3.5M31.5 20.5 35 24l-3.5 3.5",
  ],
};

function desenho(tipo: TipoCaderno): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  DESENHOS[tipo].forEach((d, i) => {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    if (i) p.classList.add("destaque");
    svg.append(p);
  });
  return svg;
}

/** Pergunta que caderno criar. Clicar num tipo já cria; `null` é desistir. */
export function perguntarCaderno(): Promise<Escolha | null> {
  return new Promise((resolver) => {
    let escolha: Escolha | null = null;
    let papel = readSetting<Papel>(CHAVE, "pautado", (v): v is Papel => PAPEIS.includes(v as Papel));

    const tipos = document.createElement("div");
    tipos.className = "tipos";
    for (const tipo of TIPOS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tipo";
      b.dataset.tipo = tipo;
      const nome = document.createElement("strong");
      nome.textContent = t(`cadernos.tipo.${tipo}`);
      const dica = document.createElement("span");
      dica.className = "muted";
      dica.textContent = t(`cadernos.tipo.${tipo}Dica`);
      b.append(desenho(tipo), nome, dica);
      b.addEventListener("click", () => {
        escolha = { tipo, papel };
        d.fechar();
      });
      tipos.append(b);
    }

    const papeis = document.createElement("fieldset");
    papeis.className = "papeis";
    const legenda = document.createElement("legend");
    legenda.textContent = t("menu.view.papel");
    papeis.append(legenda);
    for (const p of PAPEIS) {
      const rotulo = document.createElement("label");
      const r = document.createElement("input");
      r.type = "radio";
      r.name = "papel-novo";
      r.value = p;
      r.checked = p === papel;
      r.addEventListener("change", () => {
        papel = p;
        writeSetting(CHAVE, p);
      });
      rotulo.append(r, t(`commands.cadernos.papel.${p}`));
      papeis.append(rotulo);
    }

    const d = abrirDialogo(t("cadernos.novo"), [papeis, tipos], [{ texto: t("cadernos.cancelar") }]);
    d.el.classList.add("novo-caderno");
    d.el.addEventListener("close", () => resolver(escolha));
    tipos.querySelector("button")?.focus();
  });
}
