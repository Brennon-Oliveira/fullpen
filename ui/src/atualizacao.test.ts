// @vitest-environment jsdom
import { expect, it } from "vitest";
import { notasParaDom } from "./atualizacao";

it("monta títulos, listas e parágrafos, sem interpretar HTML", () => {
  const d = document.createElement("div");
  d.append(...notasParaDom("## Novidades\n\n- um\n- <b>dois</b>\n\nfim"));
  expect(d.innerHTML).toBe("<h3>Novidades</h3><ul><li>um</li><li>&lt;b&gt;dois&lt;/b&gt;</li></ul><p>fim</p>");
});
