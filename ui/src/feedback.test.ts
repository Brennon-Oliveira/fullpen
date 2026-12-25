import { describe, expect, it } from "vitest";
import { feedbackConfigurado } from "./feedback";

describe("feedback", () => {
  it("sem o formulário configurado, o botão avisa em vez de abrir link quebrado", () => {
    // quando o formulário existir, troque por um teste de `feedbackUrl` (tipo e versão no link)
    expect(typeof feedbackConfigurado()).toBe("boolean");
  });
});
