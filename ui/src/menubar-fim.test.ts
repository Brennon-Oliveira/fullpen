// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mountMenuBar } from "./menubar";

it("o botão de atualização aparece antes do de feedback, chama o clique e some", () => {
  const root = document.createElement("div");
  const fim = { texto: () => "Bug ou sugestão", dica: () => "dica", aoClicar: vi.fn() };
  const bar = mountMenuBar(root, [], fim);
  const clique = vi.fn();
  bar.setUpdate("Atualizar para 1.2.0", "dica", clique);
  const botao = root.querySelector<HTMLElement>(".updatebtn");
  expect(botao?.textContent).toBe("Atualizar para 1.2.0");
  expect(botao?.nextElementSibling?.classList.contains("feedbackbtn")).toBe(true);
  botao?.click();
  expect(clique).toHaveBeenCalledOnce();
  root.querySelector<HTMLElement>(".feedbackbtn")?.click();
  expect(fim.aoClicar).toHaveBeenCalledOnce();
  bar.setUpdate(null, "", () => {});
  expect(root.querySelector(".updatebtn")).toBeNull();
});
