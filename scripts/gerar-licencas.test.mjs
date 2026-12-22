import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FRACAS, lerCargoTree, lerPnpm, licencaPermitida, montar, PERMITIDAS, textosDaPasta, verificar } from "./gerar-licencas.mjs";

const permitidas = new Set([...PERMITIDAS, ...FRACAS]);

test("expressões SPDX: OR, AND, WITH, barra e parênteses", () => {
  for (const ok of [
    "MIT",
    "GPL-3.0-only OR MIT",
    "MIT/Apache-2.0",
    "(MIT OR Apache-2.0) AND Unicode-3.0",
    "Apache-2.0 WITH LLVM-exception",
    "MPL-2.0",
  ]) {
    assert.equal(licencaPermitida(ok, permitidas), true, ok);
  }
  for (const nao of [
    "GPL-3.0-only",
    "(MIT OR Apache-2.0) AND GPL-2.0",
    "MIT AND LGPL-2.1",
    "Apache-2.0 WITH Outra-excecao",
    "Unknown",
    "",
    "(MIT",
    "MIT OR",
  ]) {
    assert.equal(licencaPermitida(nao, permitidas), false, nao);
  }
});

test("verificar aponta só os recusados", () => {
  const pacotes = [
    { eco: "npm", nome: "a", versao: "1", licenca: "MIT" },
    { eco: "Rust", nome: "b", versao: "2", licenca: "" },
  ];
  assert.deepEqual(verificar(pacotes, permitidas), ["Rust b 2: sem licença declarada"]);
});

test("lê o cargo tree sem repetir pacote", () => {
  const saida = "a v1.0.0 (/x)\nb v2.0.0\nb v2.0.0 (*)\n\n";
  assert.deepEqual([...lerCargoTree(saida)], ["a 1.0.0", "b 2.0.0"]);
});

test("lê o pnpm: exclusões, licença declarada à mão e projeto sem dependências", () => {
  const saida = JSON.stringify({
    MIT: [{ name: "z", versions: ["1.0.0"], paths: ["/z"], homepage: "h" }],
    Unknown: [{ name: "k", versions: ["2.0.0"], paths: ["/k"] }],
    ISC: [{ name: "so-teste", versions: ["1.0.0"], paths: ["/s"] }],
  });
  const pacotes = lerPnpm(saida, { foraDoApp: ["so-"], declaradasAMao: { "k@2.0.0": "MIT" } });
  assert.deepEqual(
    pacotes.map((p) => `${p.nome}:${p.licenca}:${p.pasta}`),
    ["k:MIT:/k", "z:MIT:/z"],
  );
  assert.deepEqual(lerPnpm("No licenses in packages found\n"), []);
});

test("só os arquivos de licença da pasta entram", () => {
  const pasta = mkdtempSync(join(tmpdir(), "lic-"));
  try {
    writeFileSync(join(pasta, "LICENSE-MIT"), "texto mit\r\n");
    writeFileSync(join(pasta, "license.spdx"), "ignorar");
    writeFileSync(join(pasta, "README.md"), "ignorar");
    assert.deepEqual(textosDaPasta(pasta), ["texto mit"]);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("o markdown junta textos iguais e lista quem não tem texto", () => {
  const base = { eco: "npm", repo: "", versao: "1" };
  const texto = montar({
    app: "App",
    pacotes: [
      { ...base, nome: "a", licenca: "MIT", textos: ["MIT  texto"] },
      { ...base, nome: "b", licenca: "MIT", textos: ["MIT texto"] },
      { ...base, nome: "c", licenca: "MPL-2.0", textos: [] },
    ],
    embarcados: [{ titulo: "Fonte X", licenca: "OFL-1.1", textos: ["ofl"] }],
  });
  assert.match(texto, /### Texto 1: a 1, b 1\n/);
  assert.doesNotMatch(texto, /### Texto 2/);
  assert.match(texto, /sem arquivo de licença[\s\S]*`c` 1/);
  assert.match(texto, /Copyleft fraco[^\n]*`c`/);
  assert.match(texto, /### Fonte X/);
});
