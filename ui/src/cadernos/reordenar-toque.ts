/**
 * Segurar e arrastar para mudar a ordem de botões de um mesmo grupo da barra. Um toque comum segue
 * sendo clique; só depois de `ESPERA` ms parado o botão "pega" e passa a seguir o dedo. Os botões só
 * trocam de lugar entre si: nada sai do grupo.
 */

export const ESPERA = 380;
/** O quanto o dedo pode andar durante a espera sem desistir (tremida do dedo não conta). */
export const TOLERANCIA = 8;

export interface Reordenacao {
  container: HTMLElement;
  /** Os botões do grupo, na ordem em que estão na tela agora. */
  itens(): HTMLElement[];
  /** Chamado ao soltar, só se a posição mudou. */
  aoSoltar(de: number, para: number): void;
}

/** O índice do item mais perto do ponto: é onde o botão arrastado cai. */
export function maisPerto(centros: readonly { x: number; y: number }[], x: number, y: number): number {
  let melhor = -1;
  let dist = Number.POSITIVE_INFINITY;
  centros.forEach((c, i) => {
    const d = (c.x - x) ** 2 + (c.y - y) ** 2;
    if (d < dist) {
      dist = d;
      melhor = i;
    }
  });
  return melhor;
}

export function ligarReordenacao(r: Reordenacao): void {
  let pegou = false;
  // depois de segurar, nem o clique que vem ao soltar nem o menu de contexto do toque longo valem
  const engole = (ev: Event) => {
    if (!pegou) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };
  r.container.addEventListener("click", engole, true);
  r.container.addEventListener("contextmenu", engole, true);

  r.container.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const alvo = e.target as Node;
    const item = r.itens().find((i) => i.contains(alvo));
    if (!item) return;
    const de = r.itens().indexOf(item);
    const x0 = e.clientX;
    const y0 = e.clientY;
    let armado = false;
    const limpar = () => {
      clearTimeout(espera);
      document.removeEventListener("pointermove", mover);
      document.removeEventListener("pointerup", fim);
      document.removeEventListener("pointercancel", cancelar);
      item.classList.remove("reordenando");
      delete r.container.dataset.reordenando;
      // o clique do soltar vem logo depois do pointerup
      if (armado) setTimeout(() => (pegou = false), 60);
    };
    const espera = setTimeout(() => {
      armado = true;
      pegou = true;
      item.classList.add("reordenando");
      r.container.dataset.reordenando = "";
      navigator.vibrate?.(12);
    }, ESPERA);
    const mover = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!armado) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > TOLERANCIA) limpar();
        return;
      }
      ev.preventDefault();
      const itens = r.itens();
      const centros = itens.map((i) => {
        const b = i.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      });
      const alvoIdx = maisPerto(centros, ev.clientX, ev.clientY);
      const outro = itens[alvoIdx];
      if (!outro || outro === item) return;
      if (itens.indexOf(outro) > itens.indexOf(item)) outro.after(item);
      else outro.before(item);
    };
    const fim = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const para = r.itens().indexOf(item);
      const mudou = armado && para !== de;
      limpar();
      if (mudou) r.aoSoltar(de, para);
    };
    const cancelar = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      // o dedo foi tomado por outro gesto: volta o botão para onde estava
      if (armado) {
        const itens = r.itens();
        const base = itens.filter((i) => i !== item);
        const antes = base[de];
        if (antes) antes.before(item);
        else base[base.length - 1]?.after(item);
      }
      limpar();
    };
    document.addEventListener("pointermove", mover);
    document.addEventListener("pointerup", fim);
    document.addEventListener("pointercancel", cancelar);
  });
}
