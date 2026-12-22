# Versão

Gera uma versão nova do Fullpen: lê os commits desde a última tag, define a versão, escreve as notas, sobe a versão do workspace, testa, faz o commit de versão e cria a tag anotada.
Depois gera o instalador assinado e o publica no repositório de releases (`Brennon-Oliveira/fullpen-releases`), de onde a atualização automática baixa.

- Versão: **só** `[workspace.package].version` no `Cargo.toml` da raiz (o `tauri.conf.json` não tem versão e os crates herdam com `version.workspace = true`).
- Tag anotada `v<versão>` no commit de versão; a mensagem da tag guarda as notas.
- Commits seguem `docs/rules/commits.md`: dele sai a versão sugerida e o texto das notas.

## Argumentos

```
/versao [versao] [--bug | --minor | --major] [--commit] [--approve]
```

- `[versao]`: a versão que será a atual. Aceita `0.5.0`, `v0.5.0`, `V 0.5.0`: só os três números importam e ela é normalizada para `x.y.z`. Menos de três números: pare e pergunte.
- `--bug` soma 1 ao último número; `--minor` soma 1 ao do meio e zera o último; `--major` soma 1 ao primeiro e zera os outros.
- Sem versão e sem flag: **não escolha sozinho**. Diga a versão atual e o que os commits sugerem (tabela do passo 3) e pergunte.
- Versão e flag juntas: vale a versão; avise que a flag foi ignorada. Mais de uma flag: pare e pergunte.
- `--commit`: com a árvore suja, não pergunta: commita o que houver (por mudança lógica, `docs/rules/commits.md`) e segue. Sem a flag, pergunta.
- `--approve`: não pede aprovação das notas (passo 5); mostra no relatório e avança.

As flags só dispensam a pergunta; testes e conferências continuam valendo e qualquer falha ainda para o processo.

## 1. Pré-condições (pare se falhar)

```sh
git status --porcelain            # precisa estar vazio
git branch --show-current         # a branch principal
git fetch origin && git status -sb   # sem divergir do remoto (se houver remoto)
```

```sh
node scripts/windows-build.mjs doctor    # pré-condições do build do Windows
command -v gh && gh auth status
```
Confirme também que a chave privada das atualizações existe (caminho em `docs/rules/build-windows.md`). Sem ela, pare: sem a chave, os apps instalados recusam a versão; **nunca gere outra chave** sem o usuário saber que isso quebra a atualização de quem já instalou.

Árvore suja: **não publique código que não está em commit**. Com `--commit`, commite. Sem a flag, mostre o que falta e pergunte se é para commitar antes ou parar.

## 2. Última versão e commits desde ela

```sh
LAST=$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null)
git log "$LAST"..HEAD --no-merges --format='%h%x09%s%n%b%x1e'
```

- Sem tag `v*` ainda: use a versão atual do `[workspace.package]` como anterior e pergunte a partir de qual commit contar.
- Nenhum commit desde a tag: não há o que publicar; pare.

## 3. Próxima versão

Pelos argumentos, ou pergunte. A sugestão sai dos commits (o maior vence):

| Commits | Sobe |
|---|---|
| `!` ou `BREAKING CHANGE` | major (enquanto for `0.x`: minor; o `1.0.0` é decisão do usuário) |
| `feat` | minor |
| `fix`, `perf` ou `refactor` | patch |
| só `docs`, `test`, `build`, `ci`, `chore` | patch, mas pergunte antes se vale publicar |

A versão nova precisa ser maior que a da última tag.

## 4. Notas de versão

Em português, para quem usa o app, não para quem programa. Curto: no máximo uns 8 itens.

```markdown
## Novidades

- <o que dá para fazer agora>

## Correções

- <o que deixou de dar errado>

## Melhorias

- <mais rápido, mais estável...>
```

- Fonte: resumo e corpo dos commits. **Entra tudo o que muda algo para quem usa**, tenha ou não issue. Reescreva para o efeito visível, sem jargão (nada de "refatora", função ou arquivo).
- Junte commits do mesmo assunto. Omita seções vazias. `docs`, `test`, `build`, `ci`, `chore` ficam de fora, a menos que mudem algo para o usuário (ex.: o instalador).
- **Não cite número de issue** nem links do repositório de código nas notas: elas podem aparecer em lugares públicos.
- Mudança incompatível: diga o que muda e o que a pessoa precisa fazer.
- Escreva em `crates/app/release-notes.md` (o app embute esse arquivo; sem título de primeiro nível) e acrescente a mesma nota no **topo** de `crates/app/CHANGELOG.md` com o cabeçalho `## <nova> · <aaaa-mm-dd>` e seções em `###`. Só cabeçalhos de versão começam com `## x.y.z`; versões da mais nova para a mais antiga, sem repetir.

## 5. Confirmar com o usuário

Mostre a versão anterior, a nova, a lista de commits e as notas como vão ficar. Sem `--approve`, **espere o ok**; rejeitou: ajuste e mostre de novo.
Publicar é visível para fora (o release é público e os apps instalados vão atualizar): confirmação obrigatória sem `--approve`.

## 6. Subir a versão e testar

```sh
# só a primeira linha `version` do [workspace.package] no Cargo.toml da raiz
sed -i '0,/^version = ".*"/s//version = "<nova>"/' Cargo.toml
cargo check --workspace -q          # atualiza o Cargo.lock
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --dir ui run typecheck && pnpm --dir ui run lint && pnpm --dir ui run test
pnpm --dir ui run build
```

Confira que a linha alterada é a do `[workspace.package]`. Falhou algo: pare, desfaça a mudança de versão e das notas (`git checkout Cargo.toml Cargo.lock` e os arquivos de notas) e relate a saída.

Gere o instalador assinado sem publicar: `node scripts/release.mjs --dry-run` (build local, assinatura e `latest.json`).

## 7. Commit e tag

```sh
git add Cargo.toml Cargo.lock                   # mais os arquivos de notas, se existirem
git commit -m "chore(versao): <nova>" -m "<notas>"
git tag -a v<nova> -m "Fullpen <nova>" -m "<notas>"
git push origin <branch> v<nova>                # só se houver remoto e o usuário pedir ou confirmar
```

A tag anotada guarda as notas: `git show v<nova>`. Push da branch e da tag só com remoto e depois de perguntar ao usuário (a tag publicada não se reescreve).

## 8. Publicar

```sh
node scripts/release.mjs --skip-build
```


Publica o instalador já gerado e o `latest.json` como release `v<nova>` em `Brennon-Oliveira/fullpen-releases`. Se falhar depois da tag, não apague a tag: corrija e rode de novo. Confira que o `latest.json` do release mais recente mostra a versão nova (o GitHub pode levar alguns segundos).



## Relatório

Diga a versão, a tag e as notas.
Diga também o link do release e lembre que os apps instalados oferecem a atualização ao abrir.
