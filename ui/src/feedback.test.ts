import { describe, expect, it } from "vitest";
import { feedbackConfigurado, feedbackUrl } from "./feedback";

describe("feedbackUrl", () => {
  it("preenche o tipo e a versão", () => {
    expect(feedbackConfigurado()).toBe(true);
    const url = new URL(feedbackUrl("Sugestão de recurso", "1.2.0", "Mozilla/5.0 (Windows NT 10.0)"));
    expect(url.searchParams.get("entry.1038613989")).toBe("Sugestão de recurso");
    expect(url.searchParams.get("entry.50479888")).toBe("fullpen 1.2.0 · Mozilla/5.0 (Windows NT 10.0)");
    expect(url.searchParams.get("usp")).toBe("pp_url");
  });

  it("não tem espaços (o open_url os recusa) e vale sem a versão", () => {
    const url = feedbackUrl("Bug", "", "a b");
    expect(url).not.toMatch(/\s/);
    expect(new URL(url).searchParams.get("entry.50479888")).toBe("fullpen · a b");
  });
});
