// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { showToast } from "./toast";

describe("toast", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("mostra a mensagem com o papel certo e reaproveita o contêiner", () => {
    showToast("ok");
    showToast("falhou", "error");
    expect(document.querySelectorAll("#toasts")).toHaveLength(1);
    const [a, b] = document.querySelectorAll(".toast");
    expect(a?.getAttribute("role")).toBe("status");
    expect(b?.getAttribute("role")).toBe("alert");
    expect(b?.textContent).toBe("falhou");
  });

  it("some sozinho depois do tempo", () => {
    vi.useFakeTimers();
    showToast("x", "info", 1000);
    vi.advanceTimersByTime(999);
    expect(document.querySelector(".toast")).not.toBeNull();
    vi.advanceTimersByTime(2);
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("clicar fecha", () => {
    showToast("x");
    document.querySelector<HTMLElement>(".toast")?.click();
    expect(document.querySelector(".toast")).toBeNull();
  });
});
