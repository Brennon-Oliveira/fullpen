# Build de Windows após cada ajuste

O produto roda no Windows. O desenvolvimento pode acontecer no Windows ou em WSL/Linux/macOS. Por isso, **ao terminar qualquer ajuste que entre no app** (feature, correção; mudança só de docs não conta), gere o **build de desenvolvimento** de Windows (`node scripts/windows-build.mjs build --dev --run`) antes de dar a tarefa por concluída e diga no relatório final se passou ou falhou.

## Um script, dois modos

`scripts/windows-build.mjs` detecta o ambiente sozinho:

| Host | Modo | Saída do `.exe` |
|---|---|---|
| Windows | build nativo (`cargo build --release`) | `target/release/fullpen.exe` |
| WSL, Linux, macOS | cross-compile (`cargo xwin`) | `target/x86_64-pc-windows-msvc/release/fullpen.exe` |

```sh
node scripts/windows-build.mjs doctor              # confere as pré-condições do modo detectado
node scripts/windows-build.mjs build --dev --run   # o do dia a dia: compila, fecha o DEV aberto e abre o novo
node scripts/windows-build.mjs build --dev         # build de desenvolvimento sem abrir
node scripts/windows-build.mjs build               # .exe solto de produção
node scripts/windows-build.mjs build --installer   # instalador NSIS (produção)
node scripts/windows-build.mjs check               # imprime "ok" ou "pendencia de build"
```

- O `.exe` solto precisa de `--features tauri/custom-protocol` (o script já passa): sem ele o executável carrega o servidor de dev (`localhost:1420`) em vez do front embutido. O `cargo tauri build` injeta isso sozinho.
- Avisos `LNK4099` (pdb de `libcmt`/`libvcruntime`) no cross-compile são inofensivos.
- Se o `cargo-xwin` falhar com "Failed to setup clang-cl symlink", o link velho em `~/.cache/cargo-xwin/clang-cl` aponta para um lugar que não existe mais: apague-o e rode de novo.
- Instalador: `cargo tauri build` roda `beforeBuildCommand` (build da ui) sozinho; os comandos do `tauri.conf.json` rodam a partir de `crates/`, por isso o `--dir ../ui`.

## Build de desenvolvimento (convive com o app instalado)

Quem usa o app instalado não pode ser afetado pelo build de um ajuste: nem dados, nem janelas, nem atualização, nem atalho. Por isso o build de desenvolvimento é outro aplicativo para o sistema:

| | Produção | Desenvolvimento |
|---|---|---|
| Executável | `fullpen.exe` | `target/dev/fullpen-dev.exe` |
| Identificador (instância única, dados do WebView) | o do `tauri.conf.json` | com sufixo `.dev` |
| Pasta de dados | `fullpen` | `fullpen-dev` |
| Ícone e título | os do app | `crates/app/icons-dev/`, título e selo "DEV" |
| Atualização automática e atalho global | ligados | desligados |

- A feature `dev-build` (`crates/app/src/dev.rs`) muda o comportamento; `crates/app/tauri.dev.conf.json` muda a identidade e entra por `TAURI_CONFIG` só nessa compilação. Os dois andam juntos: use o script, não o `cargo` à mão.
- `tauri.dev.conf.json` é mesclado sobre o `tauri.conf.json`, e **listas são substituídas inteiras**: mudou algo em `app.windows` (tamanho, `visible`...), repita no arquivo de desenvolvimento.
- `--run` encerra **somente** `fullpen-dev.exe`. Nunca encerre `fullpen.exe`: é o app instalado.
- Recurso novo que registre algo no sistema (atalho global, associação, inicialização automática) confere `DEV_BUILD`.
- Produção (`build` sem `--dev`, instalador, release) remove `TAURI_CONFIG` herdado do shell.
- Em Windows, Linux ou macOS nativos também vale: `cargo tauri dev --features dev-build --config crates/app/tauri.dev.conf.json` (confira as opções com `--help`).
- Terminado o ajuste, diga no relatório se o DEV foi fechado e reaberto e a que horas. `--run` só funciona no Windows e no WSL; nos demais hosts use `build --dev` e diga que não abriu.

## Pré-condições

- **Windows:** Node, pnpm, Rust (rustup) com o alvo `x86_64-pc-windows-msvc`, `cargo install tauri-cli --version "^2" --locked`, Visual Studio Build Tools (carga "Desktop development with C++") e WebView2 (já vem no Windows 10/11 atualizado). O `doctor` só confere as ferramentas de linha de comando; MSVC e WebView2 ele pede para conferir à mão.
- **WSL/Linux/macOS:** Node, pnpm, Rust com o alvo do Windows, `cargo-tauri`, `cargo install cargo-xwin --locked`, `llvm`, `lld`, `clang` (o `tauri-winres` precisa do `llvm-rc`) e `makensis` (`sudo apt-get install -y llvm lld clang nsis`). Rode `doctor` para ver o que falta.

## Checagem automática (hook)

`check` diz que há **pendência** quando o `.exe` de desenvolvimento (em `target/dev/`) não existe ou algum arquivo vigiado é mais novo que ele (não depende do git, então pega também mudança já commitada sem build). A lista do que é vigiado e do que é ignorado vive em `scripts/windows-build.config.json` (`watch` e `ignore`); os `.md` embutidos no app contam, assets gerados devem ficar em `ignore`.

O hook `Stop` do Claude Code (`.claude/settings.json`) roda `node "$CLAUDE_PROJECT_DIR/scripts/windows-build.mjs" check --hook`: com pendência, sai com código 2 e impede o agente de encerrar o turno, mandando rodar o build. Ele bloqueia **uma vez** por encerramento (`stop_hook_active`), para não prender o agente num laço se o build falhar; nesse caso relate o erro.

## Regras

- Falhou o build: o ajuste **não** está concluído. Conserte ou relate o erro com a saída; não pule a etapa.
- Sem as ferramentas no ambiente: diga que o build de Windows não foi feito e por quê. Nunca declare "buildado" sem ter rodado.
- Mudanças só em `docs/`, `scripts/` ou outros arquivos fora de `watch` não exigem o build.
- O `.exe` e o instalador não são commitados (`target/` é ignorado).
- Sem assinatura de código no Windows: o SmartScreen avisa "editor desconhecido" na primeira execução.

## Ícones

O ícone vem de uma imagem quadrada (de preferência 1024x1024, PNG) passada a `cargo tauri icon <imagem>`, que gera `crates/app/icons/` (`32x32.png`, `128x128.png`, `icon.ico`, entre outros). Refaça o comando ao trocar a imagem e rode o build de novo. A fonte do desenho é `crates/app/icons/fullpen.svg` (logo aprovado, no padrão da BranaOS): exporte-o em 1024x1024 com fundo transparente e passe esse PNG ao comando. O `cargo tauri icon` também cria as pastas `android/` e `ios/`; apague-as, o app é só de Windows. O ícone do build de desenvolvimento (`icons-dev/`) continua vermelho, de propósito.

## Instalador

- `crates/app/windows/hooks.nsh` registra o app em "Abrir com" para `.pdf` e `.sdocx`, sem tomar o lugar do programa padrão. A extensão `.fullpen` é diferente: é do próprio app e vai em `bundle.fileAssociations`, então o instalador a deixa como programa padrão (duplo clique abre o caderno; o app já aberto o recebe pela fila `open_paths`). Ao desinstalar, os dados ficam, salvo se a pessoa marcar que quer apagá-los.
- `THIRD_PARTY_LICENSES.md` vai junto (`docs/rules/licencas.md`).

## Chave das atualizações

- Fica fora do repositório, em `~/.tauri/fullpen.key`, **sem senha**: quem tiver o arquivo consegue assinar uma atualização. Não o copie para lugar compartilhado. O caminho está em `scripts/windows-build.config.json` (`release.keyPath`); a chave pública está em `plugins.updater.pubkey` do `tauri.conf.json`.
- Guarde uma cópia segura e **nunca gere outra**: sem a original, quem já instalou não recebe mais atualização.
- Instalador assinado, sem publicar: `node scripts/release.mjs --dry-run`. O `build --installer` também assina, mas exige `TAURI_SIGNING_PRIVATE_KEY` (o caminho da chave) e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` vazia no ambiente.

## Login do Google (sincronização com o Drive)

O ID de cliente do projeto do Google entra na compilação pelas variáveis `FULLPEN_GOOGLE_CLIENT_ID` e `FULLPEN_GOOGLE_CLIENT_SECRET` (`crates/app/src/drive/mod.rs`); o script de build as herda do ambiente. Sem elas o app compila e a sincronização fica indisponível (o botão não aparece). Como criar o ID: `docs/architecture/sincronizacao.md`. O build de desenvolvimento usa a pasta **FullPen (dev)** no Drive e outro serviço no Gerenciador de Credenciais.
