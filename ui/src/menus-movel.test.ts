import { describe, expect, it } from "vitest";
import { type MenuSpec, referencedCommands } from "./menubar";
import { topMenus } from "./menus";
import { FORA_NO_CELULAR, filtrar, menusMovel } from "./menus-movel";

describe("menu do celular", () => {
  it("vira um menu só, com um submenu para cada menu do computador", () => {
    const menus = menusMovel(topMenus);
    expect(menus).toHaveLength(1);
    expect(menus[0]?.items).toHaveLength(topMenus.length);
  });

  it("não traz comando de janela, sair, atualizar, zoom da janela nem de arquivo do computador", () => {
    const ids = menusMovel(topMenus).flatMap((m) => referencedCommands(m.items));
    for (const fora of FORA_NO_CELULAR) expect(ids).not.toContain(fora);
    // o que importa continua lá
    expect(ids).toContain("caderno.novo");
    expect(ids).toContain("folha.desfazer");
    expect(ids).toContain("ferramenta.tinteiro");
  });

  it("tira submenu que ficou vazio e separador sobrando fica para o menu resolver", () => {
    const specs: MenuSpec[] = [
      { command: "a" },
      { label: () => "vazio", items: [{ command: "x" }] },
      { label: () => "cheio", items: [{ command: "x" }, { command: "b" }] },
    ];
    const r = filtrar(specs, new Set(["x"]));
    expect(r).toHaveLength(2);
    expect(JSON.stringify(referencedCommands(r))).toBe('["a","b"]');
  });
});
