// Gera o THIRD_PARTY_LICENSES.md: avisos e textos de licença de tudo que viaja no app.
//
//   node scripts/gerar-licencas.mjs           reescreve THIRD_PARTY_LICENSES.md
//   node scripts/gerar-licencas.mjs --check   não grava; sai com 1 se o arquivo está desatualizado
//
// Nos dois modos sai com 2 se aparecer dependência sem licença ou fora da lista permitida.
//
// Fontes (nada é inventado, tudo vem do que está instalado):
//   Rust: `cargo tree -e normal` (sem dependências de desenvolvimento e de build) para cada alvo
//         distribuído, mais `cargo metadata`; o texto vem do arquivo de licença do pacote.
//   UI:   `pnpm licenses list --prod`; o texto vem do arquivo de licença do pacote.
//   Dados embarcados (fontes, wasm, mapas): a lista `embarcados` da configuração.
//
// Configuração do projeto: scripts/licencas/config.json. Sem dependência npm.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SAIDA = "THIRD_PARTY_LICENSES.md";

/** Identificadores SPDX permissivos: só exigem manter o aviso. */
export const PERMITIDAS = [
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "Zlib",
  "Unicode-3.0",
  "0BSD",
  "CC0-1.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "LLVM-exception",
  "CDLA-Permissive-2.0",
];
/** Copyleft fraco, em nível de arquivo: aceito sem modificação e com o código-fonte apontado. */
export const FRACAS = ["MPL-2.0", "EPL-2.0"];

const ARQUIVO_DE_LICENCA = /^(licen[sc]e|copying|unlicense|notice)(?!.*\.spdx$)/i;

/**
 * Diz se uma expressão SPDX pode ser usada: em `OR` (ou `/`) basta um lado, em `AND` valem os dois,
 * em `WITH` a licença e a exceção. Expressão vazia ou malformada não passa.
 */
export function licencaPermitida(expressao, permitidas) {
  const tokens = String(expressao ?? "").match(/\(|\)|\/|[^\s()/]+/g) ?? [];
  let i = 0;
  let valida = tokens.length > 0;
  const atomo = () => {
    const t = tokens[i++];
    if (t === "(") {
      const v = ou();
      if (tokens[i++] !== ")") valida = false;
      return v;
    }
    if (t === undefined || t === ")" || t === "/") {
      valida = false;
      return false;
    }
    let v = permitidas.has(t);
    if (tokens[i]?.toUpperCase() === "WITH") {
      i++;
      const excecao = tokens[i++];
      v = v && permitidas.has(excecao);
    }
    return v;
  };
  const e = () => {
    let v = atomo();
    while (tokens[i]?.toUpperCase() === "AND") {
      i++;
      const outro = atomo();
      v = v && outro;
    }
    return v;
  };
  const ou = () => {
    let v = e();
    while (tokens[i] === "/" || tokens[i]?.toUpperCase() === "OR") {
      i++;
      const outro = e();
      v = v || outro;
    }
    return v;
  };
  const resultado = ou();
  return valida && i === tokens.length && resultado;
}

/** Lista de problemas de licença, uma linha por pacote recusado. */
export function verificar(pacotes, permitidas) {
  return pacotes
    .filter((p) => !licencaPermitida(p.licenca, permitidas))
    .map((p) => `${p.eco} ${p.nome} ${p.versao}: ${p.licenca || "sem licença declarada"}`);
}

/** Pares nome e versão da saída de `cargo tree --prefix none --format {p}`. */
export function lerCargoTree(saida) {
  const usados = new Set();
  for (const linha of saida.split("\n")) {
    const m = linha.match(/^(\S+) v(\S+)/);
    if (m) usados.add(`${m[1]} ${m[2]}`);
  }
  return usados;
}

/** Converte a saída de `pnpm licenses list --prod --json` na lista de pacotes (sem os textos). */
export function lerPnpm(saida, config = {}) {
  // sem dependência de produção o pnpm responde com uma frase, não com JSON
  if (!saida.trim().startsWith("{")) return [];
  const fora = config.foraDoApp ?? [];
  const pacotes = [];
  for (const [licenca, lista] of Object.entries(JSON.parse(saida))) {
    for (const p of lista) {
      if (fora.some((prefixo) => p.name.startsWith(prefixo))) continue;
      p.versions.forEach((versao, i) => {
        const aMao = config.declaradasAMao?.[`${p.name}@${versao}`];
        pacotes.push({
          eco: "npm",
          nome: p.name,
          versao,
          licenca: licenca === "Unknown" ? (aMao ?? "Unknown") : licenca,
          repo: p.homepage ?? "",
          pasta: p.paths?.[i],
        });
      });
    }
  }
  return pacotes.sort((a, b) => comparar(a.nome, b.nome) || comparar(a.versao, b.versao));
}

function comparar(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function ler(caminho) {
  return readFileSync(caminho, "utf8").replace(/\r\n/g, "\n").trim();
}

/** Textos de licença que vêm dentro da pasta do pacote. */
export function textosDaPasta(pasta) {
  if (!pasta || !existsSync(pasta)) return [];
  return readdirSync(pasta)
    .sort()
    .filter((nome) => ARQUIVO_DE_LICENCA.test(nome) && statSync(join(pasta, nome)).isFile())
    .map((nome) => ler(join(pasta, nome)))
    .filter(Boolean);
}

function textos(pacote, config, raiz) {
  const doPacote = textosDaPasta(pacote.pasta);
  if (doPacote.length) return doPacote;
  // pacote publicado sem arquivo de licença: texto copiado do repositório dele
  return (config.textosDoRepositorio?.[pacote.nome] ?? []).map((arquivo) =>
    ler(join(raiz, "scripts", "licencas", "pacotes", arquivo)),
  );
}

/** Monta o markdown final. Função pura: tudo o que vem do disco já chega lido. */
export function montar({ app, pacotes, embarcados = [], observacoes = [] }) {
  const out = [];
  const w = (linha) => out.push(linha);
  w("# Licenças de terceiros\n");
  w(
    `${app} é distribuído com as bibliotecas abaixo. Cada uma continua sob a licença dos seus autores; os avisos de copyright e os textos estão aqui, como as licenças pedem.\n`,
  );
  w("> Arquivo **gerado** por `scripts/gerar-licencas.mjs`: não edite à mão. Rode o script ao mudar uma dependência.\n");

  const fracas = pacotes.filter((p) => FRACAS.some((f) => p.licenca.includes(f)));
  if (fracas.length || observacoes.length) {
    w("## Observações\n");
    for (const o of observacoes) w(`- ${o}`);
    if (fracas.length) {
      const lista = fracas.map((p) => `\`${p.nome}\` (${p.licenca})`).join(", ");
      w(`- Copyleft fraco em nível de arquivo, usado sem modificação, com o código-fonte no repositório indicado: ${lista}.`);
    }
    w("");
  }

  w(`## Pacotes (${pacotes.length})\n`);
  w("| Pacote | Versão | Origem | Licença | Repositório |\n|---|---|---|---|---|");
  for (const p of pacotes) w(`| \`${p.nome}\` | ${p.versao} | ${p.eco} | ${p.licenca} | ${p.repo} |`);
  w("");

  // cada texto aparece uma vez, com a lista de quem o usa
  const grupos = new Map();
  for (const p of pacotes) {
    for (const texto of p.textos) {
      const chave = createHash("sha256").update(texto.replace(/\s+/g, " ")).digest("hex");
      const grupo = grupos.get(chave) ?? { texto, usos: new Set() };
      grupo.usos.add(`${p.nome} ${p.versao}`);
      grupos.set(chave, grupo);
    }
  }
  w("## Textos das licenças dos pacotes\n");
  const ordenados = [...grupos.values()]
    .map((g) => ({ texto: g.texto, usos: [...g.usos] }))
    .sort((a, b) => b.usos.length - a.usos.length || comparar(a.usos[0], b.usos[0]));
  ordenados.forEach((g, i) => {
    const resto = g.usos.length > 12 ? ` e mais ${g.usos.length - 12}` : "";
    w(`### Texto ${i + 1}: ${g.usos.slice(0, 12).join(", ")}${resto}\n`);
    w(`~~~~text\n${g.texto}\n~~~~\n`);
  });

  const semTexto = pacotes.filter((p) => !p.textos.length);
  if (semTexto.length) {
    w("## Pacotes sem arquivo de licença no pacote publicado\n");
    w("Declaram a licença nos metadados, sem o arquivo de texto. Vale a licença declarada, com o copyright dos autores do repositório indicado.\n");
    w("| Pacote | Licença declarada | Repositório |\n|---|---|---|");
    for (const p of semTexto) w(`| \`${p.nome}\` ${p.versao} | ${p.licenca} | ${p.repo} |`);
    w("");
  }

  if (embarcados.length) {
    w("## Dados embarcados\n");
    for (const item of embarcados) {
      w(`### ${item.titulo}\n`);
      w(`**Licença:** ${item.licenca}. ${item.nota ?? ""}`.trimEnd() + "\n");
      for (const texto of item.textos) w(`~~~~text\n${texto}\n~~~~\n`);
    }
  }
  return out.join("\n");
}

function rodar(comando, argumentos, cwd) {
  return execFileSync(comando, argumentos, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
    // no Windows o pnpm é um .cmd e só o shell o encontra; os argumentos são fixos ou da configuração
    shell: process.platform === "win32" && comando === "pnpm",
  });
}

function pacotesRust(config, raiz) {
  const meta = JSON.parse(rodar("cargo", ["metadata", "--format-version", "1", "--locked"], raiz));
  const porChave = new Map(meta.packages.map((p) => [`${p.name} ${p.version}`, p]));
  const usados = new Set();
  for (const alvo of config.alvos) {
    const args = ["tree", "--workspace", "--locked", "-e", "normal", "--target", alvo];
    const saida = rodar("cargo", [...args, "--prefix", "none", "--format", "{p}"], raiz);
    for (const chave of lerCargoTree(saida)) usados.add(chave);
  }
  return [...usados]
    .sort()
    .map((chave) => porChave.get(chave))
    .filter((p) => p?.source) // sem `source` é crate da casa
    .map((p) => ({
      eco: "Rust",
      nome: p.name,
      versao: p.version,
      licenca: p.license ?? "",
      repo: p.repository ?? p.homepage ?? "",
      pasta: dirname(p.manifest_path),
    }));
}

/** Lê tudo do projeto e devolve o texto gerado e os problemas de licença. */
export function gerar(raiz = RAIZ) {
  const config = JSON.parse(readFileSync(join(raiz, "scripts", "licencas", "config.json"), "utf8"));
  if (!config.alvos?.length) throw new Error("scripts/licencas/config.json: informe ao menos um alvo em `alvos`");
  const ui = lerPnpm(rodar("pnpm", ["licenses", "list", "--prod", "--json"], join(raiz, "ui")), config);
  const pacotes = [...pacotesRust(config, raiz), ...ui].map((p) => ({ ...p, textos: textos(p, config, raiz) }));
  const permitidas = new Set([...PERMITIDAS, ...FRACAS, ...(config.permitidasExtras ?? [])]);
  const embarcados = (config.embarcados ?? []).map((item) => ({
    ...item,
    textos: item.arquivos.map((arquivo) => ler(join(raiz, arquivo))),
  }));
  const texto = montar({ app: config.app, pacotes, embarcados, observacoes: config.observacoes });
  return { texto, problemas: verificar(pacotes, permitidas) };
}

function principal(argumentos) {
  const { texto, problemas } = gerar();
  if (problemas.length) {
    console.error(["licenças fora da lista permitida:", ...problemas].join("\n  "));
    return 2;
  }
  const saida = join(RAIZ, SAIDA);
  if (argumentos.includes("--check")) {
    const atual = existsSync(saida) ? readFileSync(saida, "utf8").replace(/\r\n/g, "\n") : "";
    if (atual !== texto) {
      console.error(`${SAIDA} desatualizado: rode node scripts/gerar-licencas.mjs`);
      return 1;
    }
    console.log("ok");
    return 0;
  }
  writeFileSync(saida, texto);
  console.log(`gravado: ${saida}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = principal(process.argv.slice(2));
}
