import type { Mudanca } from "./documento";
import type { Traco } from "./traco";

const ESPERA_MS = 250;
const NOVA_TENTATIVA_MS = 3000;

type Enviar = (gravar: Traco[], remover: number[]) => Promise<void>;

/**
 * Junta as mudanças e as manda para o disco pouco depois, um lote por vez. Um lote que falha volta
 * para a fila (sem passar por cima do que mudou nesse meio-tempo) e é tentado de novo.
 */
export class Gravador {
  /** id do traço para o que gravar; `null` é remover. */
  private fila = new Map<number, Traco | null>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private enviando: Promise<void> | null = null;
  private avisado = false;

  constructor(
    private readonly enviar: Enviar,
    private readonly aoFalhar: (err: unknown) => void,
  ) {}

  mudou(m: Mudanca): void {
    for (const id of m.removidos) this.fila.set(id, null);
    for (const t of m.gravados) this.fila.set(t.id, t);
    this.agendar(ESPERA_MS);
  }

  private agendar(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.gravar().catch(() => {}), ms);
  }

  /** Grava já o que houver, esperando o lote em andamento. Rejeita se não conseguir. */
  async gravar(): Promise<void> {
    while (this.enviando) await this.enviando.catch(() => {});
    clearTimeout(this.timer);
    if (this.fila.size === 0) return;
    this.enviando = this.umLote();
    try {
      await this.enviando;
    } finally {
      this.enviando = null;
    }
  }

  private async umLote(): Promise<void> {
    const lote = this.fila;
    this.fila = new Map();
    try {
      const gravar: Traco[] = [];
      const remover: number[] = [];
      for (const [id, t] of lote) t ? gravar.push(t) : remover.push(id);
      await this.enviar(gravar, remover);
      this.avisado = false;
    } catch (err) {
      this.fila = new Map([...lote, ...this.fila]);
      this.agendar(NOVA_TENTATIVA_MS);
      if (!this.avisado) this.aoFalhar(err);
      this.avisado = true;
      throw err;
    }
  }
}

/**
 * O mesmo cuidado para o que é gravado inteiro (os textos): vale sempre o estado de agora, um envio
 * por vez, e a falha é tentada de novo.
 */
export class GravadorInteiro {
  private velho = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private fila: Promise<unknown> = Promise.resolve();
  private avisado = false;

  constructor(
    private readonly enviar: () => Promise<void>,
    private readonly aoFalhar: (err: unknown) => void,
  ) {}

  mudou(): void {
    this.velho = true;
    this.agendar(ESPERA_MS);
  }

  private agendar(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.gravar().catch(() => {}), ms);
  }

  /** Grava já o que houver. Rejeita se não conseguir. */
  gravar(): Promise<void> {
    const vez = this.fila.then(async () => {
      if (!this.velho) return;
      clearTimeout(this.timer);
      this.velho = false;
      try {
        await this.enviar();
        this.avisado = false;
      } catch (err) {
        this.velho = true;
        this.agendar(NOVA_TENTATIVA_MS);
        if (!this.avisado) this.aoFalhar(err);
        this.avisado = true;
        throw err;
      }
    });
    this.fila = vez.catch(() => {});
    return vez;
  }
}
