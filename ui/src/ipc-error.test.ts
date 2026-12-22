import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { call, isIpcError, toIpcError } from "./ipc-error";

describe("isIpcError", () => {
  it("aceita code com ou sem params objeto", () => {
    expect(isIpcError({ code: "io" })).toBe(true);
    expect(isIpcError({ code: "io", params: { path: "a" } })).toBe(true);
  });
  it("recusa o resto", () => {
    expect(isIpcError("falhou")).toBe(false);
    expect(isIpcError(null)).toBe(false);
    expect(isIpcError({ code: 3 })).toBe(false);
    expect(isIpcError({ code: "io", params: "texto" })).toBe(false);
    expect(isIpcError({ code: "io", params: [1] })).toBe(false);
  });
});

describe("toIpcError", () => {
  it("mantém o erro estruturado", () => {
    const e = { code: "not_found", params: { what: "x" } };
    expect(toIpcError(e)).toBe(e);
  });
  it("embrulha params que não é objeto", () => {
    expect(toIpcError({ code: "invalid", params: "campo" })).toEqual({ code: "invalid", params: { value: "campo" } });
    expect(toIpcError({ code: "invalid", params: null })).toEqual({ code: "invalid" });
  });
  it("vira unknown com a mensagem", () => {
    expect(toIpcError("comando não existe")).toEqual({ code: "unknown", params: { message: "comando não existe" } });
    expect(toIpcError(new Error("boom"))).toEqual({ code: "unknown", params: { message: "boom" } });
    expect(toIpcError(undefined)).toEqual({ code: "unknown", params: { message: "undefined" } });
  });
});

describe("call", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("repassa comando e argumentos e devolve o resultado", async () => {
    invoke.mockResolvedValue(42);
    await expect(call<number>("soma", { a: 1 })).resolves.toBe(42);
    expect(invoke).toHaveBeenCalledWith("soma", { a: 1 });
  });
  it("rejeita sempre com IpcError", async () => {
    invoke.mockRejectedValue({ code: "lock_poisoned" });
    await expect(call("x")).rejects.toEqual({ code: "lock_poisoned" });
    invoke.mockRejectedValue("texto solto");
    await expect(call("x")).rejects.toEqual({ code: "unknown", params: { message: "texto solto" } });
  });
});
