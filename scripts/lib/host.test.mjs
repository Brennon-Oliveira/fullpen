// Testado na construção da skill: node --test 'scripts/**/*.test.mjs'
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCommand, detectHost, exePath, requirements } from "./host.mjs";

test("windows nativo não faz cross-compile", () => {
  assert.deepEqual(detectHost({ platform: "win32", env: {} }), { kind: "windows", crossCompile: false });
});
test("WSL por variável de ambiente", () => {
  assert.equal(detectHost({ platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" } }).kind, "wsl");
});
test("WSL por /proc/version", () => {
  const h = detectHost({ platform: "linux", env: {}, readProcVersion: () => "Linux 6.6 microsoft-standard-WSL2" });
  assert.deepEqual(h, { kind: "wsl", crossCompile: true });
});
test("linux comum e macos", () => {
  assert.equal(detectHost({ platform: "linux", env: {}, readProcVersion: () => "Linux 6.1 generic" }).kind, "linux");
  assert.deepEqual(detectHost({ platform: "darwin", env: {} }), { kind: "macos", crossCompile: true });
});
test("caminho do exe por modo", () => {
  assert.equal(exePath({ crossCompile: true }, "app.exe"), "target/x86_64-pc-windows-msvc/release/app.exe");
  assert.equal(exePath({ crossCompile: false }, "app.exe"), "target/release/app.exe");
});
test("cross-compile exige custom-protocol e cargo xwin", () => {
  const steps = buildCommand({ kind: "wsl", crossCompile: true }, { pkg: "app", bundle: "none" });
  assert.deepEqual(steps[0].args, ["--dir", "ui", "build"]);
  assert.ok(steps[1].args.includes("xwin") && steps[1].args.includes("tauri/custom-protocol"));
});
test("nativo usa cargo build; instalador usa cargo tauri", () => {
  const nat = buildCommand({ kind: "windows", crossCompile: false }, { pkg: "app" });
  assert.deepEqual(nat[1].args.slice(0, 2), ["build", "--release"]);
  const inst = buildCommand({ kind: "windows", crossCompile: false }, { pkg: "app", bundle: "nsis" });
  assert.deepEqual(inst[0].args, ["tauri", "build", "--bundles", "nsis"]);
  const cross = buildCommand({ kind: "linux", crossCompile: true }, { pkg: "app", bundle: "nsis" });
  assert.ok(cross[0].args.includes("cargo-xwin"));
});
test("requisitos diferem por modo", () => {
  assert.ok(requirements({ crossCompile: true }).some((r) => r.name.includes("xwin")));
  assert.ok(!requirements({ crossCompile: false }).some((r) => r.name.includes("xwin")));
});
