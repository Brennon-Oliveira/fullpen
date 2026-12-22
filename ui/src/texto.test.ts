// Só vale na variante SEM tradução (apague este teste junto com `texto.ts` ao ativar o módulo).
import { describe, expect, it } from "vitest";
import { errorMessage, t } from "./texto";

describe("texto (sem tradução)", () => {
  it("resolve chave aninhada e interpola parâmetros", () => {
    expect(t("menu.file.title")).toBe("Arquivo");
    expect(t("palette.lineHint", { total: 9 })).toBe("Digite o número da linha (1 a 9)");
  });
  it("chave inexistente devolve a chave; parâmetro ausente vira vazio", () => {
    expect(t("nao.existe")).toBe("nao.existe");
    expect(t("errors.io")).toBe("Não foi possível acessar .");
  });
  it("errorMessage traduz o código do IpcError", () => {
    expect(errorMessage({ code: "io", params: { path: "a.json" } })).toBe("Não foi possível acessar a.json.");
    expect(errorMessage({ code: "lock_poisoned" })).toContain("Reinicie");
  });
  it("código desconhecido e erro de fora caem em errors.unknown, sem expor texto bruto", () => {
    expect(errorMessage({ code: "inventado" })).toBe("Algo deu errado.");
    expect(errorMessage("falhou por dentro")).toBe("Algo deu errado.");
    expect(errorMessage(new Error("boom"))).toBe("Algo deu errado.");
  });
});
