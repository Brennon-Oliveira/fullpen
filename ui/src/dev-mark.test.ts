// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { markDevBuild } from "./dev-mark";

describe("markDevBuild", () => {
  it("marca a página uma vez só", () => {
    document.title = "App";
    markDevBuild();
    markDevBuild();
    expect(document.body.classList.contains("devbuild")).toBe(true);
    expect(document.querySelectorAll(".devtag")).toHaveLength(1);
    expect(document.title).toBe("App DEV");
  });
});
