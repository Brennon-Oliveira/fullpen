import type { Amostra } from "./pena";

/**
 * Traduz ponteiros em intenções: escrever, apagar, mover, aproximar.
 *
 * - Caneta escreve; a ponta de trás e o botão lateral apagam (também se o botão é apertado com a caneta já na folha).
 * - Dedo move a tela, com inércia (com o cadeado "Só a caneta", só dois dedos movem e aproximam); dois dedos aproximam. A palma é ignorada: enquanto a caneta toca,
 *   paira ou acabou de sair, nenhum toque conta.
 * - Mouse escreve; botão do meio ou espaço movem. Roda move, Ctrl + roda aproxima.
 *
 * A caneta chega por `pointerrawupdate`, na taxa do digitalizador (240 Hz ou mais) e sem esperar o
 * quadro. Sem ele, vêm os lotes de `getCoalescedEvents`.
 */
export interface Alvo {
  /** Posição da tela (px, relativa ao canvas) para o mundo. */
  paraMundo(x: number, y: number): { x: number; y: number };
  /** A ponta vai encostar aqui: vem antes da primeira amostra, que já depende da folha tocada. */
  pousar(x: number, y: number): void;
  /** `somar`: com Shift, junta ao que já está selecionado. */
  comecar(a: Amostra, apagar: boolean, somar: boolean): void;
  continuar(as: readonly Amostra[]): void;
  /** `movimento`: o evento do ponteiro já processado, para o sistema desenhar o rastro à frente. */
  prever(as: readonly Amostra[], movimento: PointerEvent): void;
  terminar(): void;
  cancelar(): void;
  arrastar(dx: number, dy: number): void;
  /** O mesmo, pela roda ou pelo touchpad: não há um "soltar" depois. */
  rolar(dx: number, dy: number): void;
  aproximar(fator: number, x: number, y: number, suave: boolean): void;
  /** A tela foi solta com esta velocidade (px/ms); zero, se parou antes. */
  soltar(vx: number, vy: number): void;
  /** Um gesto novo começou: pare a inércia. */
  parar(): void;
  dedoEscreve(): boolean;
  /** Rejeição de palma ligada: só a caneta escreve; um dedo sozinho não move a folha. */
  soCaneta(): boolean;
  /** A pressão medida na caneta, ajustada à mão da pessoa. */
  pressao(medida: number): number;
}

/** Depois que a caneta se afasta, por quanto tempo um toque ainda é a palma. */
const PALMA_MS = 500;
/** Com o cadeado, um contato mais largo que isto (px) é palma, não ponta de dedo. */
const CONTATO_PALMA = 30;
/** Depois de ver o botão lateral apertado, por quanto tempo (ms) um toque novo ainda apaga. */
const APAGA_MS = 300;
/** Com o cadeado, o gesto de dois dedos só começa depois deste tempo (ms) sem toque novo: a palma chega aos poucos. */
const ASSENTAR_MS = 120;

type Acao = "escrever" | "mover";

export function ligarEntrada(el: HTMLElement, alvo: Alvo): () => void {
  let ativo: { id: number; acao: Acao; dedo: boolean; x: number; y: number; apaga?: boolean } | null = null;
  const dedos = new Map<number, { x: number; y: number }>();
  let canetaVistaEm = -Infinity;
  /** O último sinal do botão lateral com a caneta no ar: apertado ou não, e quando. */
  let botaoNoAr = { apertado: false, em: -Infinity };
  /** Com o cadeado: mais de dois contatos juntos são a mão; nada vale até todos saírem da tela. */
  let mao = false;
  let ultimoToqueEm = -Infinity;
  let espaco = false;
  let rastro: { t: number; dx: number; dy: number }[] = [];
  const temBruto = "onpointerrawupdate" in window;
  let caixa = el.getBoundingClientRect();

  const local = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - caixa.left, y: e.clientY - caixa.top });
  const amostra = (e: PointerEvent): Amostra => {
    const p = local(e);
    const altitude = e.altitudeAngle ?? Math.PI / 2;
    return {
      ...alvo.paraMundo(p.x, p.y),
      // mouse e dedo não medem pressão: valem o meio
      pressao: e.pointerType === "pen" ? alvo.pressao(e.pressure) : 0.5,
      inclinacao: e.pointerType === "pen" ? 1 - altitude / (Math.PI / 2) : 0,
      t: e.timeStamp,
    };
  };
  const lote = (e: PointerEvent) => {
    const todos = e.getCoalescedEvents?.() ?? [];
    return (todos.length ? todos : [e]).map(amostra);
  };
  const palma = () => performance.now() - canetaVistaEm < PALMA_MS || (ativo?.acao === "escrever" && !ativo.dedo);
  /** O botão lateral (2) ou a ponta de trás (32, `button` 5) está apertado neste evento. */
  const lateral = (e: PointerEvent) => e.pointerType === "pen" && ((e.buttons & 34) !== 0 || e.button === 5);
  /**
   * Com a caneta no ar (pressão 0), o Samsung avisa o botão como `buttons` 1, o mesmo bit do contato; no
   * toque o bit já não o distingue. Por isso se lembra o último sinal do ar, por um instante.
   */
  const botaoVistoNoAr = (e: PointerEvent) => lateral(e) || (e.buttons & 1) !== 0;
  const apaga = (e: PointerEvent) =>
    lateral(e) || (e.pointerType === "pen" && botaoNoAr.apertado && performance.now() - botaoNoAr.em < APAGA_MS);
  const marcar = () => el.classList.toggle("movendo", espaco || ativo?.acao === "mover" || dedos.size > 0);

  function anotar(dx: number, dy: number): void {
    const t = performance.now();
    rastro = rastro.filter((r) => t - r.t < 80);
    rastro.push({ t, dx, dy });
  }
  function soltarTela(): void {
    const t = performance.now();
    const r = rastro.filter((q) => t - q.t < 80);
    rastro = [];
    if (r.length < 2) {
      alvo.soltar(0, 0);
      return;
    }
    const ms = Math.max(8, t - r[0].t);
    const soma = r.reduce((s, q) => [s[0] + q.dx, s[1] + q.dy], [0, 0]);
    alvo.soltar(soma[0] / ms, soma[1] / ms);
  }
  function largarDedos(): void {
    mao = false;
    dedos.clear();
    rastro = [];
  }

  function baixar(e: PointerEvent): void {
    caixa = el.getBoundingClientRect();
    alvo.parar();
    const p = local(e);
    if (e.pointerType === "touch") {
      if (palma()) return;
      const trava = alvo.soCaneta();
      if (trava && Math.max(e.width, e.height) > CONTATO_PALMA) return;
      el.setPointerCapture(e.pointerId);
      if (!trava && alvo.dedoEscreve() && dedos.size === 0 && !ativo) {
        ativo = { id: e.pointerId, acao: "escrever", dedo: true, ...p };
        dedos.set(e.pointerId, p);
        alvo.pousar(p.x, p.y);
        alvo.comecar(amostra(e), false, false);
        return;
      }
      dedos.set(e.pointerId, p);
      ultimoToqueEm = performance.now();
      if (trava && dedos.size > 2) mao = true;
      rastro = [];
      marcar();
      return;
    }
    if (ativo?.id === -1) {
      // um toque novo de verdade: o traço nativo ficou sem o "soltar"
      ativo = null;
      alvo.terminar();
    }
    if (ativo) return;
    if (e.pointerType === "pen") {
      canetaVistaEm = performance.now();
      largarDedos(); // a mão encostou antes da ponta: o gesto dela não vale
    }
    const mover = e.button === 1 || espaco;
    if (!mover && e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const apagar = !mover && apaga(e);
    ativo = { id: e.pointerId, acao: mover ? "mover" : "escrever", dedo: false, ...p, apaga: apagar };
    rastro = [];
    if (!mover) {
      alvo.pousar(p.x, p.y);
      alvo.comecar(amostra(e), apagar, e.shiftKey);
    }
    marcar();
  }

  function doisDedos(id: number, p: { x: number; y: number }): void {
    const antes = [...dedos.values()];
    dedos.set(id, p);
    const depois = [...dedos.values()];
    const meio = (d: { x: number; y: number }[]) => ({ x: (d[0].x + d[1].x) / 2, y: (d[0].y + d[1].y) / 2 });
    const vao = (d: { x: number; y: number }[]) => Math.max(20, Math.hypot(d[0].x - d[1].x, d[0].y - d[1].y));
    const a = meio(antes);
    const b = meio(depois);
    alvo.arrastar(b.x - a.x, b.y - a.y);
    alvo.aproximar(vao(depois) / vao(antes), b.x, b.y, false);
    anotar(b.x - a.x, b.y - a.y);
  }

  function andar(e: PointerEvent): void {
    if (e.pointerType === "pen") canetaVistaEm = performance.now();
    if (e.pointerType === "pen" && !ativo && e.pressure === 0)
      botaoNoAr = { apertado: botaoVistoNoAr(e), em: performance.now() };
    if (e.pointerType === "touch" && dedos.has(e.pointerId)) {
      const p = local(e);
      if (mao || (alvo.soCaneta() && dedos.size > 2)) {
        mao = true;
        dedos.set(e.pointerId, p);
        return;
      }
      if (dedos.size >= 2) {
        if (alvo.soCaneta() && performance.now() - ultimoToqueEm < ASSENTAR_MS) {
          // pode ser o começo da palma: os outros contatos ainda podem chegar
          dedos.set(e.pointerId, p);
          return;
        }
        if (ativo) {
          // o segundo dedo mostra que era um gesto, não escrita
          ativo = null;
          alvo.cancelar();
          marcar();
        }
        if ([...dedos.keys()].indexOf(e.pointerId) < 2) doisDedos(e.pointerId, p);
        return;
      }
      const antes = dedos.get(e.pointerId) ?? p;
      dedos.set(e.pointerId, p);
      if (!ativo) {
        // com o cadeado, um dedo só não move a folha (pode ser a mão); dois ainda aproximam
        if (alvo.soCaneta()) return;
        alvo.arrastar(p.x - antes.x, p.y - antes.y);
        anotar(p.x - antes.x, p.y - antes.y);
        return;
      }
    }
    if (!ativo || e.pointerId !== ativo.id) return;
    if (ativo.acao === "mover") {
      const p = local(e);
      alvo.arrastar(p.x - ativo.x, p.y - ativo.y);
      anotar(p.x - ativo.x, p.y - ativo.y);
      ativo.x = p.x;
      ativo.y = p.y;
      return;
    }
    if (ativo.acao === "escrever" && !ativo.apaga && !ativo.dedo && lateral(e)) {
      // o botão foi apertado com a caneta já na folha: o traço até aqui fica e daqui em diante apaga
      ativo.apaga = true;
      const p = local(e);
      alvo.terminar();
      alvo.pousar(p.x, p.y);
      alvo.comecar(amostra(e), true, false);
      return;
    }
    if (!temBruto) alvo.continuar(lote(e));
    alvo.prever((e.getPredictedEvents?.() ?? []).map(amostra), e);
  }

  function bruto(ev: Event): void {
    const e = ev as PointerEvent;
    if (ativo?.acao === "escrever" && e.pointerId === ativo.id) alvo.continuar(lote(e));
  }

  function erguer(e: PointerEvent): void {
    if (e.pointerType === "pen") canetaVistaEm = performance.now();
    if (dedos.delete(e.pointerId) && !ativo) {
      if (dedos.size === 0) {
        const eraMao = mao;
        mao = false;
        if (eraMao) rastro = [];
        else soltarTela();
      } else rastro = [];
      marcar();
      return;
    }
    if (!ativo || e.pointerId !== ativo.id) return;
    const { acao } = ativo;
    ativo = null;
    if (acao === "mover") soltarTela();
    else {
      // ao subir a pressão é zero: conta só a posição
      if (e.type === "pointerup") alvo.continuar([{ ...amostra(e), pressao: e.pointerType === "pen" ? 0.02 : 0.5 }]);
      // `pointercancel` (o sistema tomou o ponteiro) também termina: melhor um traço a mais que um perdido
      alvo.terminar();
    }
    marcar();
  }

  function roda(e: WheelEvent): void {
    e.preventDefault();
    e.stopImmediatePropagation(); // Ctrl + roda aqui é zoom da tela, não da janela (`installZoomWheel`)
    const unidade = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? el.clientHeight : 1;
    const [dx, dy] = [e.deltaX * unidade, e.deltaY * unidade];
    if (e.ctrlKey) {
      alvo.parar();
      caixa = el.getBoundingClientRect();
      const p = local(e);
      // a pinça do touchpad chega como Ctrl + roda, em passos miúdos; o clique da roda vale 100
      const clique = Math.abs(dy) >= 50;
      alvo.aproximar(Math.exp(-dy * (clique ? 0.0022 : 0.01)), p.x, p.y, clique);
    } else if (e.shiftKey && dx === 0) alvo.rolar(-dy, 0);
    else alvo.rolar(-dx, -dy);
  }

  const digitando = () =>
    document.activeElement?.matches("input, textarea, select, button, [contenteditable]") ?? false;
  function tecla(e: KeyboardEvent): void {
    if (e.code !== "Space" || (e.type === "keydown" && digitando())) return;
    if (e.type === "keydown") e.preventDefault();
    espaco = e.type === "keydown";
    marcar();
  }
  const perdeuFoco = () => {
    espaco = false;
    marcar();
  };
  const semMenu = (e: Event) => e.preventDefault();

  /**
   * Android (`MainActivity.dispatchTouchEvent`): a caneta com o botão apertado, que a WebView às vezes não
   * entrega como ponteiro, chega daqui como `fp-pen` e vira um traço de borracha. Se os eventos de
   * ponteiro chegaram (há `ativo`), os daqui são ignorados.
   */
  function nativa(ev: Event): void {
    const d = (ev as CustomEvent<{ a: number; k: boolean; x: number; y: number; p: number }>).detail;
    // o traço nativo em curso segue até o soltar, mesmo que o botão já tenha sido solto
    if (!d || (!d.k && ativo?.id !== -1)) return;
    const escala = window.devicePixelRatio || 1;
    caixa = el.getBoundingClientRect();
    const p = local({ clientX: d.x / escala, clientY: d.y / escala });
    const amostraNativa = (): Amostra => ({
      ...alvo.paraMundo(p.x, p.y),
      pressao: alvo.pressao(d.p),
      inclinacao: 0,
      t: performance.now(),
    });
    // ação do Android: 0 toque, 2 mover, 1 e 3 soltar (as próprias do Samsung, 211 a 213, seguem a mesma ordem)
    const fase = d.a === 0 || d.a === 211 ? "baixo" : d.a === 2 || d.a === 213 ? "andar" : "soltar";
    if (fase === "baixo") {
      if (ativo) return;
      alvo.parar();
      ativo = { id: -1, acao: "escrever", dedo: false, x: p.x, y: p.y, apaga: true };
      alvo.pousar(p.x, p.y);
      alvo.comecar(amostraNativa(), true, false);
    } else if (ativo?.id === -1) {
      if (fase === "andar") alvo.continuar([amostraNativa()]);
      else {
        ativo = null;
        alvo.terminar();
      }
    }
  }
  // a roda precisa chegar antes do zoom da janela, que ouve no `window` em captura
  const rodaJanela = (e: WheelEvent) => {
    if (e.target instanceof Node && el.contains(e.target)) roda(e);
  };

  window.addEventListener("fp-pen", nativa);
  el.addEventListener("pointerdown", baixar);
  el.addEventListener("pointermove", andar);
  if (temBruto) el.addEventListener("pointerrawupdate", bruto);
  el.addEventListener("pointerup", erguer);
  el.addEventListener("pointercancel", erguer);
  el.addEventListener("contextmenu", semMenu);
  window.addEventListener("wheel", rodaJanela, { passive: false, capture: true });
  window.addEventListener("keydown", tecla);
  window.addEventListener("keyup", tecla);
  window.addEventListener("blur", perdeuFoco);
  return () => {
    window.removeEventListener("fp-pen", nativa);
    window.removeEventListener("wheel", rodaJanela, { capture: true });
    window.removeEventListener("keydown", tecla);
    window.removeEventListener("keyup", tecla);
    window.removeEventListener("blur", perdeuFoco);
  };
}
