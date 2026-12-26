// Roda com: node --test 'scripts/**/*.test.mjs'
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  assetName,
  buildLatestJson,
  expandHome,
  findApk,
  findInstaller,
  parseArgs,
  plainNotes,
  readWorkspaceVersion,
  releaseUrl,
} from "./release.mjs";

test("lê a versão só de [workspace.package]", () => {
  const toml = '[workspace]\nmembers = []\n\n[workspace.dependencies]\nx = { version = "9.9.9" }\n\n[workspace.package]\nedition = "2024"\nversion = "1.2.3"\n\n[profile.release]\nversion = "0"\n';
  assert.equal(readWorkspaceVersion(toml), "1.2.3");
  assert.equal(readWorkspaceVersion("[package]\nversion = \"1.0.0\"\n"), null);
});

test("notas puras: sem # nos títulos, o resto intacto", () => {
  assert.equal(plainNotes("## Novidades\n\n- a\n\n### Correções\n- b\n"), "Novidades\n\n- a\n\nCorreções\n- b");
});

test("nome do anexo segue a regra do GitHub e a URL o codifica", () => {
  assert.equal(assetName("Meu App_1.0.0_x64-setup.exe"), "Meu.App_1.0.0_x64-setup.exe");
  assert.equal(assetName("app_1.0.0_x64-setup.exe"), "app_1.0.0_x64-setup.exe");
  assert.equal(releaseUrl("dono/repo", "v1.0.0", "a_b.exe"), "https://github.com/dono/repo/releases/download/v1.0.0/a_b.exe");
});

test("latest.json tem os campos exigidos pelo plugin updater", () => {
  const j = buildLatestJson({
    version: "1.2.3",
    notes: "## Novidades\n- a",
    signature: "assinatura\n",
    url: "https://exemplo/x.exe",
    now: new Date("2026-01-02T03:04:05.678Z"),
  });
  assert.equal(j.version, "1.2.3");
  assert.equal(j.pub_date, "2026-01-02T03:04:05Z");
  assert.deepEqual(j.platforms["windows-x86_64"], { signature: "assinatura", url: "https://exemplo/x.exe" });
  assert.equal(j.notes, "Novidades\n- a");
  const extra = { "linux-x86_64-deb": { signature: "s", url: "u" } };
  const com = buildLatestJson({ version: "1.0.0", notes: "n", signature: "a", url: "u", extraPlatforms: extra });
  assert.deepEqual(Object.keys(com.platforms), ["windows-x86_64", "linux-x86_64-deb"]);
});

test("~ vira a pasta do usuário", () => {
  assert.equal(expandHome("~/.tauri/a.key", "/home/u"), join("/home/u", ".tauri/a.key"));
  assert.equal(expandHome("/abs/a.key", "/home/u"), "/abs/a.key");
});

test("argumentos", () => {
  assert.deepEqual(parseArgs(["--dry-run", "--skip-build", "--notes-file", "n.md"]), {
    dryRun: true,
    skipBuild: true,
    notesFile: "n.md",
    noLinux: false,
    exigeAndroid: false,
  });
  assert.equal(parseArgs(["--no-linux"]).noLinux, true);
  assert.equal(parseArgs(["--exige-android"]).exigeAndroid, true);
  assert.throws(() => parseArgs(["--publicar"]));
  assert.throws(() => parseArgs(["--notes-file"]));
});

test("acha o instalador da versão, ignorando outras versões", () => {
  const raiz = mkdtempSync(join(tmpdir(), "release-"));
  const dir = join(raiz, "target/release/bundle/nsis");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "App_1.0.0_x64-setup.exe"), "a");
  writeFileSync(join(dir, "App_1.1.0_x64-setup.exe"), "b");
  const achou = findInstaller(raiz, ["target/x/release/bundle/nsis", "target/release/bundle/nsis"], "1.1.0");
  assert.equal(achou.exe, join(dir, "App_1.1.0_x64-setup.exe"));
  assert.equal(achou.sig, `${achou.exe}.sig`);
  assert.equal(findInstaller(raiz, ["target/release/bundle/nsis"], "2.0.0"), null);
});

test("acha o APK da versão, ignorando outras versões e pasta ausente", () => {
  const raiz = mkdtempSync(join(tmpdir(), "release-apk-"));
  assert.equal(findApk(raiz, "1.2.3"), null);
  const dir = join(raiz, "target/android");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "Fullpen_1.2.2_android-arm64.apk"), "x");
  assert.equal(findApk(raiz, "1.2.3"), null);
  writeFileSync(join(dir, "Fullpen_1.2.3_android-arm64.apk"), "x");
  assert.equal(findApk(raiz, "1.2.3"), join(dir, "Fullpen_1.2.3_android-arm64.apk"));
});
