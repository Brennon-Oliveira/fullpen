// Testado na construção da skill: node --test 'scripts/**/*.test.mjs'
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { buildCommand, buildEnv, detectHost, devExePath, exePath } from "./lib/host.mjs";
import { checkPending, isIgnored, parseBuildArgs, parseHookInput, restartDev } from "./windows-build.mjs";

const PASTA_SCRIPTS = dirname(fileURLToPath(import.meta.url));
const HOST = { kind: "wsl", crossCompile: true };
const EXE = "target/dev/x86_64-pc-windows-msvc/release/app.exe";
const VELHO = 1_000_000_000;

function projeto() {
  const root = mkdtempSync(join(tmpdir(), "wb-"));
  const w = (rel, t = "x") => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), t);
  };
  const quando = (rel, s) => utimesSync(join(root, rel), s, s);
  w(
    "scripts/windows-build.config.json",
    JSON.stringify({ exe: "app.exe", package: "app", watch: ["crates", "ui/src", "ui/index.html"], ignore: ["ui/src/gerado"] }),
  );
  for (const r of [EXE, "crates/app/src/lib.rs", "ui/src/a.ts", "ui/src/a.test.ts", "ui/index.html"]) w(r);
  quando(EXE, VELHO + 100);
  for (const r of ["crates/app/src/lib.rs", "ui/src/a.ts", "ui/src/a.test.ts", "ui/index.html"]) quando(r, VELHO);
  return { root, w, quando };
}
const cfg = { exe: "app.exe", watch: ["crates", "ui/src", "ui/index.html"], ignore: ["node_modules", "gen", "*.test.ts", "ui/src/gerado"] };

test("em dia quando nada é mais novo que o exe", () => {
  const p = projeto();
  assert.equal(checkPending(p.root, cfg, HOST).pending, false);
  rmSync(p.root, { recursive: true });
});
test("pendente sem exe", () => {
  const p = projeto();
  rmSync(join(p.root, EXE));
  assert.equal(checkPending(p.root, cfg, HOST).pending, true);
  rmSync(p.root, { recursive: true });
});
test("arquivo novo vigiado, inclusive .md embutido, gera pendência", () => {
  const p = projeto();
  p.w("crates/app/release-notes.md");
  p.quando("crates/app/release-notes.md", VELHO + 500);
  const r = checkPending(p.root, cfg, HOST);
  assert.equal(r.pending, true);
  assert.match(r.culprit, /release-notes\.md$/);
  rmSync(p.root, { recursive: true });
});
test("testes, gen, node_modules e caminhos ignorados não geram pendência", () => {
  const p = projeto();
  for (const r of ["ui/src/a.test.ts", "crates/app/gen/schemas/x.json", "ui/src/gerado/y.ts", "crates/app/node_modules/z.js"]) {
    p.w(r);
    p.quando(r, VELHO + 500);
  }
  assert.equal(checkPending(p.root, cfg, HOST).pending, false);
  rmSync(p.root, { recursive: true });
});
test("isIgnored", () => {
  assert.ok(isIgnored("a/b/c.test.ts", ["*.test.ts"]));
  assert.ok(isIgnored("ui/src/gerado/x.ts", ["ui/src/gerado"]));
  assert.ok(!isIgnored("ui/src/geradoX/x.ts", ["ui/src/gerado"]));
  assert.ok(isIgnored("a/gen/b", ["gen"]));
  assert.ok(!isIgnored("a/general/b", ["gen"]));
});
test("parseHookInput", () => {
  assert.equal(parseHookInput('{"stop_hook_active": true}').stop_hook_active, true);
  assert.equal(parseHookInput("").stop_hook_active, undefined);
  assert.equal(parseHookInput("{lixo").stop_hook_active, undefined);
  assert.equal(parseHookInput('{"x":1, "stop_hook_active":true').stop_hook_active, true);
});

// Roda o script real (copiado para a raiz temporária), com o JSON do hook em stdin.
function hook(root, input) {
  return spawnSync(process.execPath, [join(root, "scripts/windows-build.mjs"), "check", "--hook"], { input, encoding: "utf8" });
}
test("hook: exit 2 com pendência, exit 0 com stop_hook_active, exit 0 em dia", () => {
  const p = projeto();
  cpSync(PASTA_SCRIPTS, join(p.root, "scripts"), { recursive: true });
  // o cpSync trouxe o config REAL do projeto por cima do de teste: regrava o de teste
  p.w("scripts/windows-build.config.json", JSON.stringify({ exe: "app.exe", package: "app", watch: ["crates", "ui/src", "ui/index.html"], ignore: ["ui/src/gerado"] }));
  // o script roda no host real (não no simulado): o exe de desenvolvimento fica onde ele procura
  const exeReal = exePath(detectHost(), "app.exe", { dev: true });
  p.w(exeReal);
  p.quando(exeReal, VELHO + 100);
  p.w("crates/app/src/novo.rs");
  p.quando("crates/app/src/novo.rs", VELHO + 500);
  const a = hook(p.root, '{"hook_event_name":"Stop"}');
  assert.equal(a.status, 2);
  assert.match(a.stderr, /pendência de build/);
  assert.equal(hook(p.root, '{"stop_hook_active":true}').status, 0);
  p.quando("crates/app/src/novo.rs", VELHO);
  assert.equal(hook(p.root, "{}").status, 0);
  rmSync(p.root, { recursive: true });
});

test("o exe de produção não satisfaz o check: o hook confere o de desenvolvimento", () => {
  const p = projeto();
  rmSync(join(p.root, EXE));
  p.w("target/x86_64-pc-windows-msvc/release/app.exe");
  assert.equal(checkPending(p.root, cfg, HOST).pending, true);
  rmSync(p.root, { recursive: true });
});

test("build de desenvolvimento: feature, diretório de alvo próprio e nome -dev", () => {
  const passos = buildCommand(HOST, { pkg: "app", dev: true });
  const args = passos.at(-1).args.join(" ");
  assert.match(args, /--features tauri\/custom-protocol,dev-build/);
  assert.match(args, /--target-dir target\/dev/);
  assert.doesNotMatch(buildCommand(HOST, { pkg: "app" }).at(-1).args.join(" "), /dev-build|target-dir/);
  assert.throws(() => buildCommand(HOST, { pkg: "app", dev: true, bundle: "nsis" }));
  assert.equal(exePath({ crossCompile: false }, "app.exe", { dev: true }), "target/dev/release/app.exe");
  assert.equal(devExePath("app.exe"), "target/dev/app-dev.exe");
});

test("TAURI_CONFIG herdado nunca chega ao build de produção", () => {
  const base = { PATH: "x", TAURI_CONFIG: "{}" };
  assert.equal("TAURI_CONFIG" in buildEnv(base), false);
  assert.equal(buildEnv(base, '{"a":1}').TAURI_CONFIG, '{"a":1}');
  assert.equal(base.TAURI_CONFIG, "{}", "não altera o ambiente recebido");
});

test("opções de build", () => {
  assert.deepEqual(parseBuildArgs(["--dev", "--run", "a.txt"]), { dev: true, run: true, installer: false, files: ["a.txt"] });
  for (const ruim of [["--dev", "--installer"], ["--run"], ["--dev", "a.txt"], ["--outra"]]) {
    assert.throws(() => parseBuildArgs(ruim), ruim.join(" "));
  }
});

test("--run encerra só o processo -dev.exe e abre a cópia", () => {
  const p = projeto();
  const chamadas = [];
  const so = {
    spawnSync: (cmd, args) => {
      chamadas.push([cmd, ...args]);
      return { status: 0, stdout: '"app-dev.exe","42"' };
    },
    spawn: (cmd) => {
      chamadas.push(["abrir", cmd]);
      return { unref() {} };
    },
    pausa: () => {},
  };
  assert.equal(restartDev(p.root, { exe: "app.exe" }, HOST, [], so), 0);
  assert.deepEqual(chamadas[0], ["taskkill.exe", "/F", "/IM", "app-dev.exe"]);
  assert.deepEqual(chamadas[1], ["abrir", join(p.root, "target/dev/app-dev.exe")]);
  assert.equal(chamadas.some((c) => c.includes("app.exe")), false);
  assert.equal(restartDev(p.root, { exe: "app.exe" }, { kind: "linux" }, [], so), 1);
  rmSync(p.root, { recursive: true });
});
