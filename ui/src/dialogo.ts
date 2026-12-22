/** Diálogo modal sobre o `<dialog>` do navegador: foco preso, Esc e fundo por conta dele. */
export interface BotaoDialogo {
  texto: string;
  principal?: boolean;
  /** Devolve `false` para manter o diálogo aberto. */
  aoClicar?: () => unknown;
}

export interface Dialogo {
  el: HTMLDialogElement;
  fechar(): void;
}

export function abrirDialogo(titulo: string, corpo: Node[], botoes: BotaoDialogo[]): Dialogo {
  const el = document.createElement("dialog");
  el.className = "dialogo";
  const h = document.createElement("h2");
  h.textContent = titulo;
  const meio = document.createElement("div");
  meio.className = "dialogo-corpo";
  meio.append(...corpo);
  const pe = document.createElement("div");
  pe.className = "row dialogo-pe";
  const fechar = () => {
    if (el.open) el.close();
  };
  for (const b of botoes) {
    const bt = document.createElement("button");
    bt.type = "button";
    bt.className = b.principal ? "btn primary" : "btn";
    bt.textContent = b.texto;
    bt.addEventListener("click", () => {
      if (b.aoClicar?.() !== false) fechar();
    });
    pe.append(bt);
  }
  el.append(h, meio, pe);
  el.addEventListener("close", () => el.remove());
  document.body.append(el);
  el.showModal();
  return { el, fechar };
}
