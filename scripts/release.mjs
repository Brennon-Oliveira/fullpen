// (a sequência vem do script de release do original, que era bash + python; esta é a versão em
// Node, sem dependência npm, que roda igual no Windows, no WSL e no Linux)
//
// Gera o instalador de Windows assinado e publica a versão no repositório de releases, de onde o
// atualizador do app a baixa.
//
//   node scripts/release.mjs                    gera e publica a versão de [workspace.package]
//   node scripts/release.mjs --dry-run          gera tudo (instalador, .sig, latest.json), NÃO publica
//   node scripts/release.mjs --skip-build       publica o que já foi gerado, sem compilar de novo
//   node scripts/release.mjs --notes-file ARQ   notas da versão (padrão: crates/app/release-notes.md)
//   node scripts/release.mjs --no-linux         só Windows, num projeto que também publica Linux
//
// Config: scripts/windows-build.config.json, chave "release":
//   { "repo": "dono/repositorio-de-releases", "keyPath": "~/.tauri/<sigla>.key", "keyHasPassword": true }
// Chave privada: variável TAURI_SIGNING_PRIVATE_KEY (caminho ou conteúdo) ou `release.keyPath`.
// Senha da chave: variável TAURI_SIGNING_PRIVATE_KEY_PASSWORD, ou perguntada (sem eco) se
// `release.keyHasPassword` for true. Arquivo `.env` NÃO vale: o build do Tauri não o lê.
// Módulo linux (opcional): com `"linux": true` em `release`, gera também AppImage, .deb e .rpm
// (`scripts/lib/linux.mjs`), em paralelo com o Windows; nada é publicado se um dos dois falhar.
// `"pacman": {...}` acrescenta o pacote do Arch (`scripts/lib/pacman.mjs`).
// Usa `scripts/lib/host.mjs` (detectHost, buildCommand), o mesmo do build de Windows.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCommand, buildEnv, detectHost } from "./lib/host.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "..");
const PLATAFORMA = "windows-x86_64";

// ---- funções puras (testadas em release.test.mjs) --------------------------------------------

/** A versão de `[workspace.package]` no texto do Cargo.toml raiz, ou null. */
export function readWorkspaceVersion(cargoToml) {
  let dentro = false;
  for (const linha of cargoToml.split(/\r?\n/)) {
    const secao = linha.match(/^\s*\[([^\]]+)\]\s*$/);
    if (secao) {
      dentro = secao[1].trim() === "workspace.package";
      continue;
    }
    if (dentro) {
      const v = linha.match(/^\s*version\s*=\s*"([^"]+)"/);
      if (v) return v[1];
    }
  }
  return null;
}

/** O diálogo de atualização mostra texto puro: tira os "#" dos títulos do markdown. */
export function plainNotes(markdown) {
  return markdown
    .trim()
    .split(/\r?\n/)
    .map((l) => (l.startsWith("#") ? l.replace(/^#+/, "").trim() : l))
    .join("\n");
}

/**
 * O GitHub troca no nome do arquivo anexado tudo o que não é letra, número, ponto, hífen ou
 * sublinhado (um espaço vira ponto). A URL do latest.json tem de usar o nome FINAL do anexo.
 */
export function assetName(fileName) {
  return fileName.replace(/[^A-Za-z0-9._-]/g, ".");
}

export function releaseUrl(repo, tag, asset) {
  return `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(asset)}`;
}

/** O latest.json estático do plugin updater (formato conferido na documentação do plugin). */
export function buildLatestJson({ version, notes, signature, url, extraPlatforms = {}, now = new Date() }) {
  return {
    version,
    notes: plainNotes(notes),
    pub_date: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms: {
      [PLATAFORMA]: { signature: signature.trim(), url },
      ...extraPlatforms,
    },
  };
}

export function expandHome(p, home = homedir()) {
  if (p === "~") return home;
  return p.startsWith("~/") || p.startsWith("~\\") ? join(home, p.slice(2)) : p;
}

/** Onde o Actions deixa o APK do celular (assinado) antes de publicar. */
export const PASTA_DO_APK = join("target", "android");

/**
 * O APK da versão (`Fullpen_<versão>_android-arm64.apk`) em `dir`, relativo a `root`, ou `null`.
 * Ele sobe no mesmo release do instalador, mas fica fora do `latest.json`: o atualizador de Windows
 * só lê a plataforma dele.
 */
export function findApk(root, version, dir = PASTA_DO_APK) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return null;
  const nome = `Fullpen_${version}_android-arm64.apk`;
  return readdirSync(abs).includes(nome) ? join(abs, nome) : null;
}

export function parseArgs(argv) {
  const out = { dryRun: false, skipBuild: false, notesFile: null, noLinux: false, exigeAndroid: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--skip-build") out.skipBuild = true;
    else if (a === "--no-linux") out.noLinux = true;
    else if (a === "--exige-android") out.exigeAndroid = true;
    else if (a === "--notes-file") out.notesFile = argv[++i] ?? null;
    else throw new Error(`argumento desconhecido: ${a}`);
  }
  if (argv.includes("--notes-file") && !out.notesFile) throw new Error("--notes-file pede um caminho");
  return out;
}

/**
 * O instalador (.exe) da versão e o .sig ao lado, procurando em `dirs` (relativos a `root`).
 * Cross-compile grava em target/<triple>/release/bundle/nsis; o build nativo, em target/release/....
 * @returns {{exe: string, sig: string} | null} caminhos absolutos
 */
export function findInstaller(root, dirs, version) {
  const alvo = new RegExp(`_${version.replace(/\./g, "\\.")}_x64-setup\\.exe$`);
  let melhor = null;
  for (const d of dirs) {
    const abs = join(root, d);
    if (!existsSync(abs)) continue;
    for (const nome of readdirSync(abs)) {
      if (!alvo.test(nome)) continue;
      const exe = join(abs, nome);
      const mtime = statSync(exe).mtimeMs;
      if (!melhor || mtime > melhor.mtime) melhor = { exe, sig: `${exe}.sig`, mtime };
    }
  }
  return melhor && { exe: melhor.exe, sig: melhor.sig };
}

export const PASTAS_DO_INSTALADOR = [
  "target/x86_64-pc-windows-msvc/release/bundle/nsis",
  "target/release/bundle/nsis",
];

// ---- efeitos ---------------------------------------------------------------------------------

function falhar(msg) {
  console.error(`erro: ${msg}`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", ...opts });
}

function lerConfig() {
  const raw = JSON.parse(readFileSync(join(RAIZ, "scripts", "windows-build.config.json"), "utf8"));
  const r = raw.release ?? {};
  if (!r.repo) falhar('falta "release.repo" em scripts/windows-build.config.json (dono/repositorio-de-releases)');
  return { package: raw.package, repo: r.repo, keyPath: r.keyPath ?? null, keyHasPassword: Boolean(r.keyHasPassword), linux: Boolean(r.linux), pacman: r.pacman ?? null };
}

/** Pergunta sem eco. Só em terminal interativo. */
function perguntarSenha(pergunta) {
  return new Promise((ok, erro) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return erro(new Error("sem terminal para perguntar a senha: defina TAURI_SIGNING_PRIVATE_KEY_PASSWORD"));
    stdout.write(pergunta);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let senha = "";
    const fim = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", aoReceber);
      stdout.write("\n");
    };
    const aoReceber = (texto) => {
      for (const c of texto) {
        if (c === "\r" || c === "\n") {
          fim();
          return ok(senha);
        }
        if (c === "\u0003") {
          fim();
          process.exit(130);
        }
        if (c === "\u007f" || c === "\b") senha = senha.slice(0, -1);
        else senha += c;
      }
    };
    stdin.on("data", aoReceber);
  });
}

async function credenciais(cfg) {
  const env = {};
  let chave = process.env.TAURI_SIGNING_PRIVATE_KEY;
  // a senha herdada do ambiente pode ser de outro projeto: com a chave da config, a config decide
  const semSenha = !chave && !cfg.keyHasPassword;
  if (!chave) {
    if (!cfg.keyPath) falhar('sem chave: defina TAURI_SIGNING_PRIVATE_KEY ou "release.keyPath" na config');
    const caminho = expandHome(cfg.keyPath);
    if (!existsSync(caminho)) {
      falhar(
        `a chave privada não existe em ${caminho}. Ela fica FORA do repositório; sem ela não dá para publicar uma versão que os apps já instalados aceitem.`,
      );
    }
    chave = caminho;
  }
  env.TAURI_SIGNING_PRIVATE_KEY = chave;
  if (semSenha) {
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "";
  } else if (process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD !== undefined) {
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  } else if (cfg.keyHasPassword) {
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = await perguntarSenha("Senha da chave de assinatura: ");
  } else {
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "";
  }
  return env;
}

/** Recusa se o release já existe. Falha de consulta (sem login, sem rede) também aborta. */
function conferirReleaseInexistente(tag, repo, { obrigatorio }) {
  const r = run("gh", ["release", "view", tag, "-R", repo]);
  if (r.error) {
    if (obrigatorio) falhar("o gh (GitHub CLI) não está instalado ou não está no PATH");
    console.warn("aviso: gh indisponível; não conferi se o release já existe");
    return;
  }
  if (r.status === 0) falhar(`${tag} já foi publicada em ${repo}; suba a versão em [workspace.package] do Cargo.toml`);
  if (!/not found/i.test(`${r.stderr}${r.stdout}`)) {
    if (obrigatorio) falhar(`não consegui consultar ${repo} (gh auth status?): ${r.stderr.trim()}`);
    console.warn(`aviso: não consegui consultar ${repo}: ${r.stderr.trim()}`);
  }
}

function compilar(cfg, env) {
  const host = detectHost();
  const passos = buildCommand(host, { pkg: cfg.package, bundle: "nsis" });
  for (const p of passos) {
    console.log(`> ${p.cmd} ${p.args.join(" ")}   (em ${p.cwd})`);
    // sem TAURI_CONFIG: o instalador é sempre o de produção, mesmo com a config de desenvolvimento no shell
    const ambiente = buildEnv({ ...process.env, ...env });
    const r = spawnSync(p.cmd, p.args, { cwd: join(RAIZ, p.cwd), stdio: "inherit", env: ambiente });
    if (r.error || r.status !== 0) falhar(`o passo de build falhou: ${p.cmd} ${p.args.join(" ")}`);
  }
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    falhar(e.message);
  }
  const cfg = lerConfig();
  const version = readWorkspaceVersion(readFileSync(join(RAIZ, "Cargo.toml"), "utf8"));
  if (!version) falhar("não achei a versão em [workspace.package] do Cargo.toml");
  const tag = `v${version}`;
  const conf = JSON.parse(readFileSync(join(RAIZ, "crates", "app", "tauri.conf.json"), "utf8"));
  const produto = conf.productName ?? "app";

  const notesFile = resolve(RAIZ, args.notesFile ?? "crates/app/release-notes.md");
  if (!existsSync(notesFile)) falhar(`notas da versão não encontradas: ${notesFile}`);
  const notes = readFileSync(notesFile, "utf8");
  if (!notes.trim()) falhar(`as notas da versão estão vazias: ${notesFile}`);

  // importado só quando pedido: sem o módulo linux o arquivo nem existe
  const linux = cfg.linux && !args.noLinux ? await import("./lib/linux.mjs") : null;
  if (linux && !args.skipBuild && !linux.supportsLinuxBuild(detectHost())) {
    falhar("os pacotes de Linux só são gerados num Linux (ou WSL); use um deles ou --no-linux");
  }
  if (cfg.linux && args.noLinux) console.warn("aviso: sem Linux, quem usa o app no Linux não receberá esta versão");

  conferirReleaseInexistente(tag, cfg.repo, { obrigatorio: !args.dryRun });
  const env = await credenciais(cfg);
  if (!args.skipBuild) {
    if (linux) {
      const falhas = await linux.buildBoth({ root: RAIZ, host: detectHost(), pkg: cfg.package, env: { ...process.env, ...env } });
      if (falhas.length) falhar(`nada foi publicado; falhou: ${falhas.join(", ")}`);
    } else {
      compilar(cfg, env);
    }
  }

  const inst = findInstaller(RAIZ, PASTAS_DO_INSTALADOR, version);
  if (!inst) falhar(`instalador da versão ${version} não encontrado em ${PASTAS_DO_INSTALADOR.join(" ou ")}: gere antes de publicar`);
  if (!existsSync(inst.sig)) {
    falhar(`falta ${inst.sig}: o build só gera o .sig com createUpdaterArtifacts=true e a chave de assinatura definida`);
  }

  // Tudo o que sobe fica numa pasta própria, com o nome final do anexo.
  const saida = join(RAIZ, "target", "release-staging");
  mkdirSync(saida, { recursive: true });
  const nomeOriginal = inst.exe.split(/[\\/]/).pop();
  const anexo = assetName(nomeOriginal);
  const exeFinal = join(saida, anexo);
  copyFileSync(inst.exe, exeFinal);
  const anexosLinux = [];
  let extraPlatforms = {};
  if (linux) {
    const { found, missing } = linux.findLinuxPackages(RAIZ, version);
    if (missing.length) falhar(`falta no build de Linux: ${missing.join(", ")} (pacote e .sig em ${linux.BUNDLE_DIR})`);
    const urls = {};
    for (const [tipo, p] of Object.entries(found)) {
      const nome = assetName(p.file.split(/[\\/]/).pop());
      copyFileSync(p.file, join(saida, nome));
      anexosLinux.push(join(saida, nome));
      urls[tipo] = releaseUrl(cfg.repo, tag, nome);
    }
    extraPlatforms = linux.linuxPlatforms(found, urls, (f) => readFileSync(f, "utf8"));
    // o atualizador do Tauri não conhece pacman: o pacote sobe, mas fica fora do latest.json
    if (cfg.pacman) {
      const { buildPacman } = await import("./lib/pacman.mjs");
      anexosLinux.push(buildPacman({ deb: found.deb.file, version, outDir: saida, meta: cfg.pacman }));
    }
  }
  // o APK do celular vai no mesmo release, sem entrar no latest.json
  const apk = findApk(RAIZ, version);
  if (args.exigeAndroid && !apk) falhar(`falta o APK da versão ${version} em ${PASTA_DO_APK}: nada foi publicado`);
  const anexosAndroid = [];
  if (apk) {
    const nome = assetName(apk.split(/[\\/]/).pop());
    copyFileSync(apk, join(saida, nome));
    anexosAndroid.push(join(saida, nome));
  }
  const latest = buildLatestJson({
    extraPlatforms,
    version,
    notes,
    signature: readFileSync(inst.sig, "utf8"),
    url: releaseUrl(cfg.repo, tag, anexo),
  });
  const latestPath = join(saida, "latest.json");
  writeFileSync(latestPath, `${JSON.stringify(latest, null, 2)}\n`);

  console.log(`gerado: ${exeFinal}`);
  console.log(`gerado: ${latestPath}`);
  for (const a of [...anexosLinux, ...anexosAndroid]) console.log(`gerado: ${a}`);
  if (args.dryRun) {
    console.log(`--dry-run: nada foi publicado. Publicaria ${tag} em ${cfg.repo}.`);
    return;
  }

  const r = spawnSync(
    "gh",
    ["release", "create", tag, "-R", cfg.repo, "--title", `${produto} ${version}`, "--notes-file", notesFile, exeFinal, latestPath, ...anexosLinux, ...anexosAndroid],
    { stdio: "inherit" },
  );
  if (r.error || r.status !== 0) falhar("gh release create falhou");
  console.log(`publicado: https://github.com/${cfg.repo}/releases/tag/${tag}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => falhar(e.message));
}
