# Licenças e dependências

O app distribui bibliotecas de terceiros. Regras para isso não virar problema:

- **Nada de copyleft forte.** GPL, AGPL, LGPL, EUPL, SSPL e afins não entram como dependência (Rust, npm ou dado embarcado) sem decisão explícita do mantenedor. Copyleft fraco em nível de arquivo (MPL-2.0, EPL-2.0) é aceito quando o componente é usado sem modificação e com o código-fonte apontado.
- **`THIRD_PARTY_LICENSES.md` é gerado**, não editado à mão: `node scripts/gerar-licencas.mjs`.
- **Mudou uma dependência** (`Cargo.lock`, `ui/pnpm-lock.yaml`) ou o que se copia para dentro do app: rode o script e commite o resultado junto. `node scripts/gerar-licencas.mjs --check` diz se está em dia.
- Licença que o script não conhece: **leia-a**, decida e, se for aceitar, acrescente em `permitidasExtras` de `scripts/licencas/config.json`, com o motivo em `observacoes`. Pacote publicado sem o texto: copie-o do repositório dele para `scripts/licencas/pacotes/` e registre em `textosDoRepositorio`.
- Fonte, imagem, wasm ou tabela embarcada entra em `embarcados` no mesmo commit.
- O arquivo vai no instalador (`bundle.resources` do `crates/app/tauri.conf.json`).
- Antes de acrescentar dependência, veja se poucas linhas não resolvem.
