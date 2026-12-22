// Testado na construção da skill (WSL, node --test): lógica de pendência, ignorados, leitura do JSON do hook,
// código de saída 2 e laço evitado por stop_hook_active. NÃO testado: build real e modo nativo do Windows.
//
// Um único script para o build de Windows. Sem dependência npm.
//   node scripts/windows-build.mjs check [--hook]        diz se o .exe de desenvolvimento está em dia (hook: exit 2)
//   node scripts/windows-build.mjs build --dev [--run] [arquivo ...]
//                          build de desenvolvimento (convive com o app instalado); --run fecha só o DEV e o reabre
//   node scripts/windows-build.mjs build [--installer]   build de produção: o .exe (ou o instalador NSIS)
//   node scripts/windows-build.mjs doctor                confere as pré-condições do modo detectado
// Config: scripts/windows-build.config.json { exe, package, watch, ignore }.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCommand, buildEnv, detectHost, devExePath, exePath, requirements } from "./lib/host.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "..");

const CONF_DEV = "crates/app/tauri.dev.conf.json";

const IGNORADOS_PADRAO = ["node_modules", "gen", "target", "dist", ".git", "*.test.ts", "*.spec.ts"];

export function loadConfig(root = RAIZ) {
  const raw = JSON.parse(readFileSync(join(root, "scripts", "windows-build.config.json"), "utf8"));
  return {
    exe: raw.exe,
    package: raw.package,
    watch: raw.watch ?? [],
    ignore: [...IGNORADOS_PADRAO, ...(raw.ignore ?? [])],
  };
}

/**
 * Um caminho (relativo, com "/") é ignorado se:
 * - o padrão é "*.ext" e o nome termina com esse sufixo;
 * - o padrão não tem "/" e é igual a algum segmento do caminho;
 * - o padrão tem "/" e o caminho é igual a ele ou começa por ele + "/".
 */
export function isIgnored(rel, patterns) {
  const segs = rel.split("/");
  const name = segs[segs.length - 1];
  return patterns.some((p) => {
    if (p.startsWith("*.")) return name.endsWith(p.slice(1));
    if (p.includes("/")) return rel === p || rel.startsWith(p + "/");
    return segs.includes(p);
  });
}

/** Primeiro arquivo vigiado mais novo que `limite` (ms), ou null. Poda diretórios ignorados antes de descer. */
export function findNewer(root, watch, ignore, limite) {
  function visit(rel) {
    if (isIgnored(rel, ignore)) return null;
    const abs = join(root, rel);
    let st;
    try {
      st = statSync(abs);
    } catch {
      return null;
    }
    if (st.isDirectory()) {
      for (const nome of readdirSync(abs).sort()) {
        const achou = visit(`${rel}/${nome}`);
        if (achou) return achou;
      }
      return null;
    }
    return st.mtimeMs > limite ? rel : null;
  }
  for (const w of watch) {
    const achou = visit(w.replace(/\\/g, "/").replace(/\/$/, ""));
    if (achou) return achou;
  }
  return null;
}

/** @returns {{pending: boolean, reason: string, exe: string, culprit?: string}} */
export function checkPending(root, config, host) {
  const rel = exePath(host, config.exe, { dev: true });
  const exe = join(root, rel);
  if (!existsSync(exe)) return { pending: true, reason: "o .exe não existe", exe: rel };
  const culprit = findNewer(root, config.watch, config.ignore, statSync(exe).mtimeMs);
  if (culprit) return { pending: true, reason: `arquivo mais novo que o .exe: ${culprit}`, exe: rel, culprit };
  return { pending: false, reason: "em dia", exe: rel };
}

/** Lê o JSON do hook; tolera entrada vazia ou inválida. */
export function parseHookInput(text) {
  if (!text || !text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    return /"stop_hook_active"\s*:\s*true/.test(text) ? { stop_hook_active: true } : {};
  }
}

function readStdin() {
  // O hook entrega o JSON no stdin e fecha. Em terminal interativo não espera nada.
  if (process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function run(step, root, env) {
  console.log(`> ${step.cmd} ${step.args.join(" ")}   (em ${step.cwd})`);
  const r = spawnSync(step.cmd, step.args, {
    cwd: join(root, step.cwd),
    stdio: "inherit",
    env,
    shell: process.platform === "win32", // pnpm e cargo-tauri podem ser .cmd no Windows
  });
  return r.status ?? 1;
}

function probe(req) {
  const tenta = (p) => spawnSync(p[0], p.slice(1), { encoding: "utf8", shell: process.platform === "win32" });
  const r = tenta(req.probe);
  if (r.error || r.status !== 0) {
    for (const alt of req.alt ?? []) {
      const a = tenta(alt);
      if (!a.error && a.status === 0) return true;
    }
    return false;
  }
  return req.expect ? r.stdout.includes(req.expect) : true;
}

function cmdCheck(args, root, config, host) {
  const hook = args.includes("--hook");
  // Já bloqueou uma vez neste encerramento: deixa passar para não prender o agente num laço.
  if (hook && parseHookInput(readStdin()).stop_hook_active === true) return 0;
  const r = checkPending(root, config, host);
  if (hook) {
    if (!r.pending) return 0;
    console.error(
      `pendência de build (${r.reason}): rode "node scripts/windows-build.mjs build --dev --run" (docs/rules/build-windows.md) e reporte o resultado antes de encerrar.`,
    );
    return 2;
  }
  console.log(r.pending ? "pendencia de build" : "ok");
  return 0;
}

const pausa = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Copia o .exe para o nome `-dev.exe`. Logo depois de encerrar o processo o Windows ainda pode segurar o arquivo. */
function copiar(de, para, tentativas = 5) {
  for (let i = 1; ; i++) {
    try {
      copyFileSync(de, para);
      return true;
    } catch (e) {
      if (i >= tentativas) {
        console.error(`não consegui copiar para ${para}: ${e.message}`);
        return false;
      }
      pausa(500);
    }
  }
}

/** No WSL o .exe não entende caminhos do Linux: converte os que existem. */
function caminhoParaWindows(host, arg) {
  if (host.kind !== "wsl" || !existsSync(arg)) return arg;
  const r = spawnSync("wslpath", ["-w", resolve(arg)], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : arg;
}

/**
 * Encerra SOMENTE o processo de desenvolvimento (`<nome>-dev.exe`), troca o executável e o abre de novo.
 * `so` isola o que toca o sistema, para teste.
 */
export function restartDev(root, config, host, files, so = { spawnSync, spawn, pausa }) {
  if (host.kind !== "windows" && host.kind !== "wsl") {
    console.error("--run só funciona no Windows ou no WSL: aqui o .exe não abre.");
    return 1;
  }
  const rel = devExePath(config.exe);
  const destino = join(root, rel);
  const imagem = rel.split("/").pop();
  const ext = host.kind === "wsl" ? ".exe" : "";
  so.spawnSync(`taskkill${ext}`, ["/F", "/IM", imagem], { stdio: "ignore", timeout: 20_000 });
  so.pausa(1000);
  if (!copiar(join(root, exePath(host, config.exe, { dev: true })), destino)) return 1;
  const filho = so.spawn(destino, files.map((a) => caminhoParaWindows(host, a)), { detached: true, stdio: "ignore" });
  filho.on?.("error", (e) => console.error(`não consegui abrir ${rel}: ${e.message}`));
  filho.unref();
  for (let i = 0; i < 10; i++) {
    so.pausa(1000);
    const r = so.spawnSync(`tasklist${ext}`, ["/FI", `IMAGENAME eq ${imagem}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
    if (String(r.stdout ?? "").toLowerCase().includes(imagem.toLowerCase())) {
      console.log(`${imagem} aberto às ${new Date().toLocaleTimeString("pt-BR")}`);
      return 0;
    }
  }
  console.error(`${imagem} não ficou aberto`);
  return 1;
}

/** Separa as opções de `build`. Argumentos soltos são arquivos para o app de desenvolvimento abrir. */
export function parseBuildArgs(args) {
  const out = { dev: false, run: false, installer: false, files: [] };
  for (const a of args) {
    if (a === "--dev") out.dev = true;
    else if (a === "--run") out.run = true;
    else if (a === "--installer") out.installer = true;
    else if (a.startsWith("--")) throw new Error(`opção desconhecida: ${a}`);
    else out.files.push(a);
  }
  if (out.dev && out.installer) throw new Error("--dev não gera instalador (instalador é sempre de produção)");
  if (out.run && !out.dev) throw new Error("--run só vale com --dev");
  if (out.files.length && !out.run) throw new Error("arquivos só valem com --dev --run");
  return out;
}

function cmdBuild(args, root, config, host) {
  let opts;
  try {
    opts = parseBuildArgs(args);
  } catch (e) {
    console.error(e.message);
    return 64;
  }
  const { dev } = opts;
  let devConfig = null;
  if (dev) {
    try {
      devConfig = readFileSync(join(root, CONF_DEV), "utf8");
    } catch (e) {
      console.error(`não consegui ler ${CONF_DEV}: ${e.message}`);
      return 1;
    }
  }
  const env = buildEnv(process.env, devConfig);
  const steps = buildCommand(host, { pkg: config.package, bundle: opts.installer ? "nsis" : "none", dev });
  console.log(`host: ${host.kind} (${host.crossCompile ? "cross-compile" : "build nativo"})${dev ? ", desenvolvimento" : ""}`);
  for (const s of steps) {
    const code = run(s, root, env);
    if (code !== 0) {
      console.error(`falhou (código ${code}). Rode "node scripts/windows-build.mjs doctor" para conferir as pré-condições.`);
      return code;
    }
  }
  const saida = exePath(host, config.exe, { dev });
  if (!dev) {
    console.log(`saída: ${saida}`);
    return 0;
  }
  if (opts.run) return restartDev(root, config, host, opts.files);
  // Sem --run: atualiza a cópia se der (se o DEV estiver aberto o Windows a trava, e não faz mal).
  try {
    copyFileSync(join(root, saida), join(root, devExePath(config.exe)));
    console.log(`saída: ${devExePath(config.exe)}`);
  } catch {
    console.log(`saída: ${saida}`);
  }
  return 0;
}

function cmdDoctor(host) {
  console.log(`host: ${host.kind} (${host.crossCompile ? "cross-compile com cargo-xwin" : "build nativo"})`);
  let faltando = 0;
  for (const req of requirements(host)) {
    if (req.manual) {
      console.log(`  ?  ${req.name}: confira à mão (${req.hint})`);
      continue;
    }
    const ok = probe(req);
    if (!ok) faltando++;
    console.log(`  ${ok ? "ok" : "--"} ${req.name}${ok ? "" : `: ${req.hint}`}`);
  }
  return faltando ? 1 : 0;
}

export function main(argv, root = RAIZ) {
  const [sub, ...resto] = argv;
  const host = detectHost();
  if (sub === "doctor") return cmdDoctor(host);
  if (sub !== "check" && sub !== "build") {
    console.error("uso: node scripts/windows-build.mjs check [--hook] | build [--dev [--run] [arquivo ...]] [--installer] | doctor");
    return 64;
  }
  let config;
  try {
    config = loadConfig(root);
  } catch (e) {
    console.error(`não consegui ler scripts/windows-build.config.json: ${e.message}`);
    return sub === "check" && resto.includes("--hook") ? 0 : 1; // o hook não deve quebrar por config ausente
  }
  return sub === "check" ? cmdCheck(resto, root, config, host) : cmdBuild(resto, root, config, host);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
