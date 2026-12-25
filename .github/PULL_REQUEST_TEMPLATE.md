<!-- Título no formato dos commits: tipo(escopo): resumo no imperativo, em português. Veja docs/rules/commits.md. -->

## O que muda para quem usa

<!-- O efeito da mudança, não os arquivos alterados. -->

## Por quê

<!-- Contexto, decisão, o que foi descartado. Se resolve uma issue: Refs #n -->

## Como testei

<!-- Comandos que rodou e o que viu no app (use FULLPEN_DATA_DIR de teste). -->

## Lista de conferência

- [ ] `cargo test --workspace`, `pnpm --dir ui run test` e `pnpm --dir ui run build` passam
- [ ] Abri o app e vi a mudança funcionando
- [ ] Testes novos para o que mudou (obrigatório em `crates/core`)
- [ ] `docs/` atualizado
- [ ] Mexi em dependências: rodei `node scripts/gerar-licencas.mjs` e commitei o resultado
- [ ] Nenhuma gravação fora de `write_atomic`
- [ ] Commits no formato do projeto, em português
