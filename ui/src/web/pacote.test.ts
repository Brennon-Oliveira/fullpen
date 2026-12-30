import { describe, expect, it } from "vitest";
import { arquivoDeTinta, crc32, zip } from "./pacote";

describe("pacote .fullpen", () => {
  it("crc32 bate com o valor conhecido", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("tinta vazia é só o cabeçalho", () => {
    expect(new TextDecoder().decode(arquivoDeTinta([]))).toBe("FPTINTA1");
  });

  it("o zip lista as partes com tamanho e crc certos", () => {
    const dados = new TextEncoder().encode("olá");
    const z = zip(new Map([["textos", dados]]));
    const v = new DataView(z.buffer);
    // fim do diretório central: 1 entrada
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint16(z.length - 22 + 10, true)).toBe(1);
    // cabeçalho local: crc e tamanho
    expect(v.getUint32(14, true)).toBe(crc32(dados));
    expect(v.getUint32(22, true)).toBe(dados.length);
    expect(new TextDecoder().decode(z.subarray(30 + 6, 30 + 6 + dados.length))).toBe("olá");
  });
});
