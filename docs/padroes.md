# Padrões aplicados

Registro mantido pelas skills do plugin `branaos`. Edite à mão só para corrigir fatos.

## Estado atual

| Skill | Versão do plugin | Data | Partes aplicadas |
| --- | --- | --- | --- |
| criar-projeto-tauri | 1.12.0 | 2026-12-22 | base, interface, instancia-unica, janelas, instalador, atualizacao, licencas, primeira funcionalidade, harness |
| setup-harness | 1.12.0 | 2026-12-22 | docs, ponteiros, regras, commits, skills |

## Histórico

### 2026-12-22 · criar-projeto-tauri · plugin 1.12.0

- Modo: criação
- Partes aplicadas: base, moldura e tema, módulos `instancia-unica`, `janelas`, `instalador`, `atualizacao` e `licencas`, primeira funcionalidade (`cadernos`), harness
- Respostas:
  - Nome visível: Fullpen; sigla: `fullpen`; identificador: `com.branaos.fullpen`
  - Idioma: pt-BR, sem tradução
  - Primeira funcionalidade: contexto `cadernos`, entidade `Caderno`
  - Tema: destaque #3B5BDB, neutro frio, raio 10 px, escuro quase preto neutro, fonte do sistema, tema inicial do sistema
  - Janelas: sem preview em janela própria e sem opcionais (manter no topo, atalho global, barra sem moldura); a principal pode ficar sem abas (`MAIN_ALWAYS_HAS_ITEM = false`) e mostra a biblioteca
  - Instalador: "Abrir com" para `.pdf`, sem virar o leitor padrão
  - Atualização: releases em `Brennon-Oliveira/fullpen-releases`; chave em `~/.tauri/fullpen.key`, com senha
  - Avisos de licenças: sim
  - Não escolhidos: Linux, editor, tradução, código aberto, site, skill de README, issues no GitHub
- Decisões caso a caso:
  - Só Windows, com build nativo
  - Ícone provisório
  - A funcionalidade `cadernos` substitui o exemplo CRUD: a tinta usa um diário só com acréscimos em vez de `write_atomic` a cada traço, e a ponte leva tinta e PDF em binário (`docs/architecture/tinta.md`)
  - `lib.rs` encerra o processo quando a janela principal fecha: a reserva e a sombra, escondidas, o manteriam vivo
  - `boot.ts` mostra a janela `spare-*` que volta da sessão anterior com abas
  - `AGENTS.md` fica fora da vigilância do build (`scripts/windows-build.config.json`)
- Pendências:
  - Imagem definitiva do ícone
  - Criar a chave de atualização, guardar cópia e preencher `plugins.updater.pubkey`
  - Criar o repositório de releases
  - O teste `hook: exit 2 com pendência...` de `scripts/windows-build.test.mjs` supõe o caminho de saída do WSL e falha no Windows nativo; o hook em si funciona. A correção é na skill

### 2026-12-22 · setup-harness · plugin 1.12.0

- Modo: aplicação inicial, acionada por `criar-projeto-tauri`
- Partes aplicadas: docs, ponteiros, regras, commits, skills
- Decisões caso a caso: `commits` é a única regra geral; `persistencia` cobre também `cadernos.rs` e `tinta.rs`; skill de projeto só `versao`
- Pendências: nenhuma
