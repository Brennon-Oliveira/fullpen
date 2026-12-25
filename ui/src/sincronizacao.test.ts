import { describe, expect, it } from "vitest";
import { quando, rotulo } from "./sincronizacao";

describe("rotulo", () => {
  it("esconde o botão quando esta versão não tem login", () => {
    expect(rotulo({ estado: "indisponivel" })).toBeNull();
  });
  it("diz o estado e traduz o erro", () => {
    expect(rotulo({ estado: "ocioso", ultima: 0 }, 5 * 60000)?.dica).toContain("5 min");
    expect(rotulo({ estado: "erro", codigo: "cota" })?.dica).toMatch(/cheio/);
    expect(rotulo({ estado: "erro", codigo: "nada" })?.dica).toMatch(/Algo deu errado/);
    expect(rotulo({ estado: "sem_login" })?.texto).toMatch(/entrar/);
  });
});

describe("quando", () => {
  it("conta em minutos, horas e dias", () => {
    expect(quando(null, 0)).toMatch(/ainda não/);
    expect(quando(0, 30000)).toMatch(/agora/);
    expect(quando(0, 3 * 3600000)).toBe("3 h");
    expect(quando(0, 3 * 86400000)).toBe("3 d");
  });
});
