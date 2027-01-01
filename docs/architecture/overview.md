# Arquitetura

## Camadas

```
ui/ (TypeScript, WebView)  --invoke-->  crates/app (Tauri 2)  --chama-->  crates/core (Rust puro)
        ^                                    |                                  |
        |  eventos (emit)                    |  AppState (Mutex por campo)      |  Store -> disco
        +------------------------------------+                                  +-> escrita atômica
```

| Camada | Pasta | Responsabilidade | Nunca |
|---|---|---|---|
| core | `crates/core` | Modelo, regras, persistência. Testável sem Tauri | Depender de `tauri`; conhecer UI; devolver texto para o usuário |
| app | `crates/app` | Adaptar: comandos IPC, estado da janela, permissões, plugins | Ter regra de negócio; usar `unwrap` em lock; devolver `String` de erro |
| ui | `ui/` | Tela, interação, textos, tema, preferências visuais | Tocar disco ou rede por conta própria; importar Rust; ter regra de negócio |

## Onde mora cada tipo de regra

| Tipo de regra | Onde mora | Exemplo neutro (domínio `tarefas`) |
|---|---|---|
| Modelo e invariantes | `crates/core/src/model.rs` e módulos por assunto | `Tarefa` não pode ter título vazio |
| Persistência | `crates/core/src/store.rs`, `atomic.rs`, `migrate.rs` | `Store::salvar_tarefa` grava de forma atômica |
| Formato do arquivo e versão | `crates/core/src/model.rs` + `migrate.rs` | `Session.version` e a migração de `v1` para `v2` |
| Comando IPC | `crates/app/src/commands/<assunto>.rs` | `listar_tarefas`, `salvar_tarefa` |
| Erro que o usuário vê | código em `IpcError`; texto na UI | `errors.not_found` em `ui/src/textos.json` |
| Permissão da janela | `crates/app/capabilities/*.json` | quais comandos de plugin a janela usa |
| Ação do usuário | `ui/src/commands.ts` (registro único) | `tarefas.nova` com atalho e rótulo |
| Menu e paleta | derivados do registro, `ui/src/menus.ts` | nenhum atalho escrito à mão |
| Preferência visual | `ui/src/prefs.ts`, `theme.ts` | tema claro/escuro/sistema, zoom |
| Chamada ao Rust | `ui/src/api.ts` (um método por comando) | `api.listarTarefas()` |
| Janela, aba, arrastar | módulo `janelas` (Rust genérico + TS puro) | rótulo de janela, geometria por rótulo |
| Arquivo aberto pelo sistema | módulo `instancia-unica` | fila `open_paths` e evento `open-paths` |
| Instalador do Windows | `crates/app/windows/` e opções NSIS em `tauri.conf.json` | associação de arquivos |
| Versão publicada | `scripts/release.mjs` e 3 comandos do updater | `latest.json` e assinatura |
| Aviso de versão nova (botão na barra, sem interromper) | `ui/src/atualizacao.ts`, `menubar.ts` (`setUpdate`) | procura 5 s após abrir; o diálogo só abre no clique |
| Bugs e sugestões (formulário do Drive) | `ui/src/feedback.ts`, botão fixo em `menubar.ts` | link pré-preenchido com versão e `userAgent` |
| Cadernos (biblioteca, papel, lixeira) | `crates/core/src/cadernos.rs`, `commands/cadernos.rs`, `ui/src/cadernos/` | `caderno_criar` |
| Cursor, borracha, formas (reconhecidas e a ferramenta de formas) e rabisco que apaga | `ui/src/cadernos/{cursor,corte,formas,rabisco}.ts`, ligados em `editor.ts` | ver `tinta.md` |
| Cursor e laço (selecionar e mover) | `ui/src/cadernos/selecao.ts`, ligado em `editor.ts` | ver "Cursor e laço" em `tinta.md` |
| Opções da ferramenta, tamanhos, pressão e favoritas | `ui/src/cadernos/{ferramentas,opcoes,controle,barra}.ts` | ver "Opções da ferramenta" em `tinta.md` |
| Segurar e arrastar para ordenar favoritas e ferramentas da barra (só dentro do grupo, nunca entre grupos) | `ui/src/cadernos/reordenar-toque.ts`, `barra-layout.ts` (`reordenar`, `aplicarOrdem`, `Layout.ordem`), `ferramentas.ts` (`moverFavorita`) | toque comum segue sendo clique; a espera é de 380 ms; a ordem das ferramentas vai no layout da barra e a das favoritas nas escolhas |
| Texto digitado na folha | `crates/core/src/textos.rs`, `commands/cadernos.rs`, `ui/src/cadernos/{textos,camada-textos}.ts` | ver "Texto digitado" em `tinta.md` |
| Tinta e PDF | `crates/core/src/tinta.rs`, `crates/app/src/pdf.rs`, `ui/src/cadernos/{pena,pintor,camada-pdf}.ts` | ver `tinta.md` |
| Tipos de caderno, folhas e vista lateral | `crates/core/src/cadernos.rs`, `ui/src/cadernos/{navegacao,paginas,novo-caderno}.ts`, ligados em `editor.ts` | ver "Três tipos de caderno" em `tinta.md` |
| Pesquisar na escrita e convertê-la em texto | `crates/core/src/escrita.rs`, `crates/app/src/escrita.rs`, `commands/escrita.rs`, `ui/src/cadernos/{pesquisa,localizar,converter}.ts` | ver "Ler a escrita" em `tinta.md` |
| Exportar em PDF e imagem | `crates/core/src/exportar/`, `crates/app/src/imagem.rs`, `commands/exportar.rs`, `ui/src/cadernos/exportar.ts` | ver "Exportar" em `tinta.md` |
| Pastas da biblioteca | `crates/core/src/pastas.rs`, `commands/pastas.rs`, `ui/src/cadernos/{pastas,acoes-pastas,biblioteca}.ts` | ver "Pastas" em `tinta.md` |
| Abrir um `.fullpen` solto (o exportado pela versão web) como caderno | `crates/core/src/abrir_pacote.rs` (cria pasta nova, nunca sobrescreve: mesmo id e igual abre o que já existe, diferente entra como cópia com id novo; o ZIP é reconhecido pelo `caderno.json`, porque o `.sdocx` também é ZIP), `importar_em` em `commands/cadernos.rs`; Windows: `bundle.fileAssociations` do `tauri.conf.json` (programa padrão) e a fila `open_paths`; Android: filtros `VIEW` no manifesto e `MainActivity.abrirPedido` (copia o `content://` para `cache/abrir/`, `take_open_paths` o recolhe) | teste com o arquivo gerado pelo `pacote.ts` em `crates/core/testdata/web.fullpen` |
| Importar PDF e notas do Samsung Notes | `crates/core/src/{importar.rs,sdocx/}`, `commands/cadernos.rs`, `ui/src/cadernos/importar.ts` | leitor próprio; ver "Importar" em `tinta.md` |
| Sincronização com o Google Drive | `crates/core/src/sincronizar/` (motor, arrumação em `estrutura.rs`, trait `Remoto`, estado), `crates/app/src/drive/` (cliente do Drive, login, Drive falso) | ver `sincronizacao.md`; o hash dos arquivos é FNV-1a, nunca crc32 (o diário termina cada registro com o próprio crc) |
| Versão de celular (Android) | `crates/app/gen/android/`, `ui/src/{movel,menus-movel}.ts`, `#[cfg(desktop)]` em `crates/app` | mesmo `core` e mesma interface; ver `docs/rules/build-android.md` |
| Versão web (experimental): várias notas em folha infinita, sem Tauri | `ui/web.html`, `ui/vite.web.config.ts`, `ui/src/web/` (usa o mesmo `Editor`, `Documento` e `pintor`); notas no IndexedDB (`armazem.ts`), endereço `#<id>` por nota (sem `#` = nota nova), exporta PNG e `.fullpen` (ZIP com as partes do app, `pacote.ts`); o app instalado abre esse `.fullpen` (linha acima) | `pnpm --dir ui run dev:web` (porta 1421); publicada em `/app/` pelo `pages.yml`; sem PDF, Drive nem atualização |
| Site de divulgação | `site/`, `.github/workflows/pages.yml` | página estática no GitHub Pages; ver `site/README.md` |

Funcionalidade nova entra aqui como uma linha, não como parágrafo em `docs/AGENTS.md`.

## Como um comando atravessa as camadas

1. **core**: função pura ou método do `Store` com teste (`#[cfg(test)]`, `tempfile::tempdir()`).
2. **app**: em `commands/<assunto>.rs`, `#[tauri::command]` que pega o estado com `lock()`, chama o core e devolve `IpcResult<T>`. Registra em `commands/mod.rs`.
3. **permissão**: só se usar plugin de frontend; comando próprio não precisa.
4. **ui**: método em `api.ts` (tipos escritos à mão, espelhando o Rust), chamado por um comando do registro ou por uma tela. Erro vem como `IpcError`; exiba com `errorMessage`.
5. **teste** em cada camada que mudou; ao fim, build do Windows.

## Persistência

Pasta de dados por `Store::open_default()` (variável `FULLPEN_DATA_DIR` sobrepõe, para teste). Sessão em JSON com `version`; arquivo corrompido vira `.corrupt` e o app abre com sessão vazia. Detalhe e proibições: `docs/rules/persistencia.md`.

## Estado e concorrência

`AppState` guarda cada parte em seu `Mutex`; nunca segure dois locks ao mesmo tempo sem ordem fixa (descrita em `state.rs`) e nunca segure lock durante I/O lento ou `await`. Lock envenenado vira `IpcError` (`lock_poisoned`), sem pânico.

## Janelas e eventos

| Rótulo | Janela |
|---|---|
| `main` | Principal: biblioteca e abas. Fechá-la encerra o app |
| `win-*` | Flutuantes com abas |
| `spare-*` | Reserva escondida e já carregada, que passa a flutuante quando uma aba sai (e guarda o rótulo) |
| `ghost` | Sombra da aba durante o arrasto |

| Evento | De, para | Dado |
|---|---|---|
| `tab-incoming` | Rust, janela de destino | a aba que chegou |
| `drag-over`, `drag-leave` | Rust, janela sob o cursor | posição e título |
| `ghost-title` | Rust, `ghost` | título |
| `open-paths` | Rust, `main` | nenhum: a interface esvazia a fila |
| `caderno-ativar` | Rust, janela que já mostra o caderno | id do caderno |
| `caderno-exportando` | Rust, a janela que pediu | nada: o destino foi escolhido e o trabalho começou |
| `escrita-lida` | Rust, todas | id do caderno cuja escrita acabou de ser lida |
| `app-saindo` | `main`, flutuantes | nenhum: gravem e fechem |
| `update-progress` | Rust, todas | bytes baixados e total |

Na interface, ouça com `listenHere` (`events.ts`): o `listen` global recebe também o que é de outra janela.
