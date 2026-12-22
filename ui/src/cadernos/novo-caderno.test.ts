// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { perguntarCaderno } from "./novo-caderno";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  // o jsdom não abre <dialog>
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});
const um = <T extends HTMLElement>(s: string) => document.querySelector<T>(s) as T;

describe("novo caderno", () => {
  it("oferece os três tipos, e clicar em um já escolhe", async () => {
    const r = perguntarCaderno();
    expect([...document.querySelectorAll<HTMLElement>(".tipo")].map((b) => b.dataset.tipo)).toEqual([
      "folhas",
      "rolagem",
      "infinita",
    ]);
    um(".tipo[data-tipo=rolagem]").click();
    expect(await r).toEqual({ tipo: "rolagem", papel: "pautado" });
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("lembra o último papel", async () => {
    const primeira = perguntarCaderno();
    um("input[value=quadriculado]").click();
    um(".tipo[data-tipo=folhas]").click();
    expect(await primeira).toEqual({ tipo: "folhas", papel: "quadriculado" });
    const segunda = perguntarCaderno();
    expect(um<HTMLInputElement>("input[value=quadriculado]").checked).toBe(true);
    um(".dialogo-pe button").click();
    expect(await segunda).toBeNull();
  });
});
