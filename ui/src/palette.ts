import { commands, isEnabled, runCommand, shortcutOf } from "./commands";
import { type PaletteSymbol, type Parsed, parseQuery, rank } from "./palettecore";

/** Um item da lista do app (por exemplo, recentes). Os comandos vêm sozinhos do registro. */
export interface PaletteItem {
  name: string;
  detail?: string;
  /** Texto pequeno à direita. */
  badge?: string;
  run: () => void;
}

/** Textos da paleta. Os padrões são em português; o boot entrega os traduzidos quando há módulo de tradução. */
export interface PaletteTexts {
  placeholderItems: string;
  placeholderCommands: string;
  placeholderLine: string;
  placeholderSymbols: string;
  nothingFound: string;
  nothingYet: string;
  searching: string;
  noSymbols: string;
  noSymbolsHere: string;
  noLines: string;
  lineHint: (total: number) => string;
  lineGo: (line: number, col?: number) => string;
  lineBeyond: (total: number) => string;
}

export const DEFAULT_PALETTE_TEXTS: PaletteTexts = {
  placeholderItems: "Buscar… (> comandos, : linha, @ símbolo)",
  placeholderCommands: "Comando…",
  placeholderLine: "Número da linha (linha:coluna)",
  placeholderSymbols: "Símbolo deste arquivo…",
  nothingFound: "Nada encontrado.",
  nothingYet: "Nada para mostrar ainda.",
  searching: "Procurando…",
  noSymbols: "Aqui não há símbolos.",
  noSymbolsHere: "Nenhum símbolo.",
  noLines: "Aqui não há linhas.",
  lineHint: (total) => `Digite o número da linha (1 a ${total})`,
  lineGo: (line, col) => `Ir para a linha ${line}${col ? `, coluna ${col}` : ""}`,
  lineBeyond: (total) => `são ${total} linhas`,
};

/** O que a paleta pede ao app. Tudo é opcional: sem nada, ela lista só os comandos do registro. */
export interface PaletteHost {
  items?(): PaletteItem[];
  symbols?(): Promise<PaletteSymbol[] | null>;
  /** Total de linhas do que está aberto, ou `null` se não há texto. */
  lineCount?(): number | null;
  gotoLine?(line: number, col?: number): void;
  gotoPos?(pos: number): void;
  /** Devolve o foco a quem o tinha (ao fechar sem escolher nada). */
  refocus?(): void;
  texts?: Partial<PaletteTexts>;
}

interface Row {
  name: string;
  detail?: string;
  badge?: string;
  indent?: number;
  run: () => void;
  /** Campos da busca aproximada. */
  keys: string[];
}

const MAX_ROWS = 200;

/** Janelinha única da paleta: o prefixo do que se digita troca o modo (itens, `>`, `:`, `@`). */
export function openPalette(host: PaletteHost = {}, initial = "") {
  const tx: PaletteTexts = { ...DEFAULT_PALETTE_TEXTS, ...host.texts };
  const defaultMode = host.items ? "items" : "commands";
  document.querySelector(".palette-backdrop")?.remove();
  const back = document.createElement("div");
  back.className = "modal-backdrop palette-backdrop";
  const box = document.createElement("div");
  box.className = "modal";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const input = document.createElement("input");
  input.className = "modal-search";
  input.spellcheck = false;
  input.value = initial;
  const list = document.createElement("div");
  list.className = "modal-list";
  box.append(input, list);
  back.append(box);
  document.body.append(back);

  let rows: Row[] = [];
  let sel = 0;
  let symbols: PaletteSymbol[] | null | undefined; // undefined = ainda não pedidos
  let asked = false;
  let done = false;

  const finish = (refocus: boolean) => {
    if (done) return;
    done = true;
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    if (refocus) host.refocus?.();
  };
  const choose = (r: Row | undefined) => {
    if (!r) return;
    finish(false);
    r.run();
  };

  const commandRows = (): Row[] =>
    commands()
      .filter((c) => isEnabled(c.id))
      .map((c) => {
        const label = c.label();
        return { name: label, badge: shortcutOf(c.id) || undefined, run: () => void runCommand(c.id), keys: [label] };
      });

  const itemRows = (): Row[] => (host.items?.() ?? []).map((i) => ({ ...i, keys: [i.name, i.detail ?? ""] }));

  const symbolRows = (all: PaletteSymbol[]): Row[] =>
    all.map((s) => ({
      name: s.label,
      badge: s.meta,
      indent: s.depth,
      run: () => host.gotoPos?.(s.pos),
      keys: [s.label],
    }));

  const build = (p: Parsed): Row[] => {
    if (p.mode === "line") {
      const total = host.lineCount?.() ?? null;
      if (total === null) return [];
      const line = p.line;
      return [
        {
          name: line === undefined ? tx.lineHint(total) : tx.lineGo(Math.min(Math.max(line, 1), total), p.col),
          detail: line !== undefined && line > total ? tx.lineBeyond(total) : undefined,
          run: () => line !== undefined && host.gotoLine?.(line, p.col),
          keys: [],
        },
      ];
    }
    if (p.mode === "symbols") return rank(symbolRows(symbols ?? []), p.text, (r) => r.keys);
    if (p.mode === "items") return rank(itemRows(), p.text, (r) => r.keys);
    return rank(commandRows(), p.text, (r) => r.keys);
  };

  const placeholder = (p: Parsed) =>
    ({
      items: tx.placeholderItems,
      commands: tx.placeholderCommands,
      line: tx.placeholderLine,
      symbols: tx.placeholderSymbols,
    })[p.mode];

  const emptyText = (p: Parsed) => {
    if (p.mode === "line") return tx.noLines;
    if (p.mode === "symbols") {
      if (symbols === undefined) return tx.searching;
      return symbols === null ? tx.noSymbols : p.text ? tx.nothingFound : tx.noSymbolsHere;
    }
    return p.text ? tx.nothingFound : tx.nothingYet;
  };

  const render = () => {
    const p = parseQuery(input.value, defaultMode);
    input.placeholder = placeholder(p);
    rows = build(p);
    sel = Math.min(sel, Math.max(0, rows.length - 1));
    if (rows.length === 0) {
      const empty = document.createElement("div");
      empty.className = "modal-empty";
      empty.textContent = emptyText(p);
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(
      ...rows.slice(0, MAX_ROWS).map((r, i) => {
        const row = document.createElement("div");
        row.className = `modal-row${i === sel ? " sel" : ""}`;
        const name = document.createElement("span");
        name.className = "modal-name";
        name.textContent = r.name;
        if (r.indent) name.style.paddingLeft = `${r.indent * 14}px`;
        row.append(name);
        const meta = document.createElement("span");
        meta.className = "modal-meta";
        if (r.detail) {
          const d = document.createElement("span");
          d.className = "modal-detail";
          d.textContent = r.detail;
          meta.append(d);
        }
        if (r.badge) {
          const b = document.createElement("span");
          b.className = "modal-badge";
          b.textContent = r.badge;
          meta.append(b);
        }
        row.append(meta);
        row.addEventListener("click", () => choose(r));
        return row;
      }),
    );
    list.querySelector(".sel")?.scrollIntoView?.({ block: "nearest" });
  };

  /** Os símbolos só são calculados quando o modo `@` aparece (uma vez por abertura). */
  const ensureSymbols = () => {
    if (asked || !host.symbols) return;
    asked = true;
    void host.symbols().then((s) => {
      if (done) return;
      symbols = s;
      render();
    });
  };

  const onInput = () => {
    sel = 0;
    if (parseQuery(input.value, defaultMode).mode === "symbols") ensureSymbols();
    render();
  };

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[sel]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = Math.max(0, Math.min(Math.min(rows.length, MAX_ROWS) - 1, sel + (e.key === "ArrowDown" ? 1 : -1)));
      render();
    }
  }

  input.addEventListener("input", onInput);
  back.addEventListener("mousedown", (e) => e.target === back && finish(true));
  document.addEventListener("keydown", onKey, true);
  onInput();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
