// Testado na construção da skill (WSL, node --test): detectHost e buildCommand nos modos wsl/linux/macos/windows
// com ambiente simulado; a detecção real foi conferida em WSL. Executar o build nativo no Windows NÃO foi testado.
//
// Detecção do host e montagem dos comandos de build de Windows. Sem dependência npm.
import { readFileSync } from "node:fs";

export const WINDOWS_TARGET = "x86_64-pc-windows-msvc";
/** Diretório de alvo só do build de desenvolvimento: não disputa o cache com o de produção. */
export const DEV_TARGET_DIR = "target/dev";

/**
 * Descobre onde o script roda e se o build de Windows exige cross-compile.
 * `deps` existe para teste: { platform, env, readProcVersion }.
 * @returns {{kind: "windows"|"wsl"|"linux"|"macos", crossCompile: boolean}}
 */
export function detectHost(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const readProcVersion =
    deps.readProcVersion ??
    (() => {
      try {
        return readFileSync("/proc/version", "utf8");
      } catch {
        return "";
      }
    });

  if (platform === "win32") return { kind: "windows", crossCompile: false };
  if (platform === "darwin") return { kind: "macos", crossCompile: true };
  if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) return { kind: "wsl", crossCompile: true };
  if (/microsoft|wsl/i.test(readProcVersion())) return { kind: "wsl", crossCompile: true };
  return { kind: "linux", crossCompile: true };
}

/**
 * Caminho do .exe gerado, relativo à raiz do projeto, com separador "/".
 * Cross-compile grava em target/<triple>/release; o build nativo, em target/release.
 */
export function exePath(host, exeName, { dev = false } = {}) {
  const base = dev ? DEV_TARGET_DIR : "target";
  return host.crossCompile ? `${base}/${WINDOWS_TARGET}/release/${exeName}` : `${base}/release/${exeName}`;
}

/** Cópia do .exe de desenvolvimento com nome próprio: encerrá-la nunca alcança o app instalado. */
export function devExePath(exeName) {
  return `${DEV_TARGET_DIR}/${exeName.replace(/\.exe$/i, "")}-dev.exe`;
}

/**
 * Ambiente do build. `TAURI_CONFIG` herdado do shell sempre sai (um build de produção nunca pode levar o
 * identificador de desenvolvimento); só entra quando `devConfig` (o texto do tauri.dev.conf.json) é passado.
 */
export function buildEnv(base, devConfig = null) {
  const env = { ...base };
  delete env.TAURI_CONFIG;
  if (devConfig !== null) env.TAURI_CONFIG = devConfig;
  return env;
}

/**
 * Monta os passos do build. Cada passo: { cmd, args, cwd } (cwd relativo à raiz).
 * opts: { pkg: nome do crate do app, bundle: "none" | "nsis", dev: build de desenvolvimento }
 * - bundle "none": só o .exe solto (verificação rápida), com o front embutido (custom-protocol).
 * - bundle "nsis": o instalador, pelo `cargo tauri build`, que já injeta custom-protocol.
 */
export function buildCommand(host, opts) {
  const pkg = opts.pkg;
  const bundle = opts.bundle ?? "none";
  const dev = opts.dev ?? false;
  if (dev && bundle !== "none") throw new Error("o build de desenvolvimento não gera instalador");
  const features = dev ? "tauri/custom-protocol,dev-build" : "tauri/custom-protocol";
  const alvo = dev ? ["--target-dir", DEV_TARGET_DIR] : [];
  const steps = [];

  if (bundle === "nsis") {
    // `cargo tauri build` chama beforeBuildCommand (build da ui) sozinho.
    const args = ["tauri", "build", "--bundles", "nsis"];
    if (host.crossCompile) args.push("--runner", "cargo-xwin", "--target", WINDOWS_TARGET);
    steps.push({ cmd: "cargo", args, cwd: "crates/app" });
    return steps;
  }

  steps.push({ cmd: "pnpm", args: ["--dir", "ui", "build"], cwd: "." });
  if (host.crossCompile) {
    // Sem `--features tauri/custom-protocol` o .exe carrega o servidor de dev em vez do front embutido.
    steps.push({
      cmd: "cargo",
      args: ["xwin", "build", "--release", "--target", WINDOWS_TARGET, "-p", pkg, "--features", features, ...alvo],
      cwd: ".",
    });
  } else {
    steps.push({
      cmd: "cargo",
      args: ["build", "--release", "-p", pkg, "--features", features, ...alvo],
      cwd: ".",
    });
  }
  return steps;
}

/** Ferramentas exigidas por modo, para o `doctor`. Cada item: { name, probe: [cmd, ...args], hint }. */
export function requirements(host) {
  const common = [
    { name: "node", probe: ["node", "--version"], hint: "instale o Node (versão de engines.node)" },
    { name: "pnpm", probe: ["pnpm", "--version"], hint: "corepack enable ou npm i -g pnpm" },
    { name: "cargo", probe: ["cargo", "--version"], hint: "instale o Rust pelo rustup" },
    { name: "cargo-tauri", probe: ["cargo", "tauri", "--version"], hint: 'cargo install tauri-cli --version "^2" --locked' },
    { name: "alvo Rust do Windows", probe: ["rustup", "target", "list", "--installed"], expect: WINDOWS_TARGET, hint: `rustup target add ${WINDOWS_TARGET}` },
  ];
  if (!host.crossCompile) {
    return [
      ...common,
      { name: "MSVC Build Tools", manual: true, hint: "instale 'Visual Studio Build Tools' com a carga 'Desktop development with C++'" },
      { name: "WebView2", manual: true, hint: "já vem no Windows 10/11 atualizado; senão instale o Evergreen Runtime" },
    ];
  }
  return [
    ...common,
    { name: "cargo-xwin", probe: ["cargo", "xwin", "--version"], hint: "cargo install cargo-xwin --locked" },
    { name: "makensis (NSIS)", probe: ["makensis", "-VERSION"], hint: "sudo apt-get install -y nsis (Linux) ou brew install makensis (macOS)" },
    { name: "clang", probe: ["clang", "--version"], hint: "sudo apt-get install -y llvm lld clang" },
    { name: "lld", probe: ["lld", "--version"], alt: [["ld.lld", "--version"], ["lld-link", "--version"]], hint: "sudo apt-get install -y lld" },
    { name: "llvm-rc", probe: ["llvm-rc", "-h"], hint: "sudo apt-get install -y llvm (o tauri-winres precisa do llvm-rc)" },
  ];
}
