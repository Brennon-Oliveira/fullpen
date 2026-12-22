import { describe, expect, it } from "vitest";
import { importavel, nomeDoArquivo, oQueFicouDeFora } from "./importar";

describe("importar", () => {
  it("aceita PDF e nota do Samsung Notes, em qualquer caixa", () => {
    expect(["a.pdf", "C:\\x\\b.SDOCX", "c.docx", "sdocx", "d.pdf.txt"].map(importavel)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(nomeDoArquivo("C:\\notas\\Aula 1.sdocx")).toBe("Aula 1.sdocx");
  });

  it("só fala do que faltou", () => {
    expect(oQueFicouDeFora({ objetos: 0, tracos: 0, folhas: 0, pdfs: 0, modelos: 0 })).toBe("");
    expect(oQueFicouDeFora({ objetos: 2, tracos: 0, folhas: 0, pdfs: 1, modelos: 0 })).toBe(
      "imagens ou caixas de texto (2) e PDFs que não abriram (1)",
    );
  });
});
