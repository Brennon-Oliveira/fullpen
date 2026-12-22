/** Um ajuste numérico: arraste a barra ou escreva o número. */
export interface Controle {
  readonly el: HTMLElement;
  mostrar(valor: number): void;
}

export function controle(o: {
  rotulo: string;
  min: number;
  max: number;
  valor: number;
  /** O que cada ponta da barra quer dizer. */
  pontas?: readonly [string, string];
  aoMudar(valor: number): void;
}): Controle {
  const el = document.createElement("div");
  el.className = "controle";
  const campo = (tipo: "range" | "number") => {
    const i = document.createElement("input");
    i.type = tipo;
    i.min = String(o.min);
    i.max = String(o.max);
    i.step = "1";
    i.setAttribute("aria-label", o.rotulo);
    return i;
  };
  const [barra, numero] = [campo("range"), campo("number")];
  const pintar = (v: number) => {
    barra.value = String(v);
    barra.style.setProperty("--parte", `${((v - o.min) / (o.max - o.min)) * 100}%`);
  };
  const mostrar = (v: number) => {
    pintar(v);
    // no meio da digitação, o campo é da pessoa
    if (document.activeElement !== numero) numero.value = String(v);
  };
  const valido = (texto: string) => {
    const v = Math.round(Number(texto));
    return texto.trim() !== "" && Number.isFinite(v) ? v : null;
  };
  barra.addEventListener("input", () => {
    const v = Number(barra.value);
    numero.value = String(v);
    pintar(v);
    o.aoMudar(v);
  });
  numero.addEventListener("input", () => {
    const v = valido(numero.value);
    if (v === null || v < o.min || v > o.max) return; // "1" a caminho de "18"
    pintar(v);
    o.aoMudar(v);
  });
  numero.addEventListener("change", () => {
    const v = Math.max(o.min, Math.min(o.max, valido(numero.value) ?? Number(barra.value)));
    numero.value = String(v);
    pintar(v);
    o.aoMudar(v);
  });
  numero.addEventListener("focus", () => numero.select());

  const nome = document.createElement("span");
  nome.textContent = o.rotulo;
  const linha = document.createElement("div");
  linha.className = "controle-linha";
  linha.append(nome, numero);
  el.append(linha, barra);
  if (o.pontas) {
    const p = document.createElement("div");
    p.className = "controle-pontas muted";
    for (const texto of o.pontas) {
      const s = document.createElement("span");
      s.textContent = texto;
      p.append(s);
    }
    el.append(p);
  }
  mostrar(o.valor);
  return { el, mostrar };
}
