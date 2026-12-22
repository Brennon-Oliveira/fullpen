# Commits e títulos de PR

Os commits são a fonte das notas de versão: a skill `versao` lê o histórico desde a última tag, calcula a próxima versão e escreve as notas a partir dos commits. Commit mal escrito vira nota de versão ruim ou versão errada.

## Formato

`tipo(escopo opcional): resumo`

Tipos: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`.

- `feat`: capacidade nova para quem usa o projeto. Gera versão minor.
- `fix`: correção de comportamento errado. Gera versão patch.
- `perf`, `refactor`: melhoria sem mudar o comportamento esperado.
- `docs`, `test`, `build`, `ci`, `chore`: manutenção; ficam fora das seções principais das notas.

## Resumo

- Em **português**, no **imperativo**, na primeira linha, curto.
- Descreve o **efeito da mudança para quem usa o projeto**, não o arquivo alterado.
  - Bom: `feat(cadernos): permite exportar o PDF com as anotações`
  - Ruim: `feat: altera pintor.ts`
- O escopo é a área do produto afetada (opcional).

## Corpo

Obrigatório quando a mudança não é trivial: explique **o que mudou e por quê** (o contexto, a decisão, o que foi descartado). Linha em branco entre o resumo e o corpo.

## Mudança incompatível

Coloque `!` depois do tipo (e do escopo) e acrescente o rodapé:

```
feat(cadernos)!: troca o formato do diário de tinta

BREAKING CHANGE: cadernos salvos por esta versão não abrem nas anteriores. Atualize todos os computadores antes de copiar cadernos entre eles.
```

O rodapé explica o que quebra e **o que fazer para migrar**. Mudança incompatível gera versão major.

## Um commit por mudança lógica

Não misture feature, correção e refatoração no mesmo commit. Cada commit deve ficar coerente e, quando possível, passar nos testes sozinho.

## Pull requests

O título do PR segue o mesmo formato (`tipo(escopo): resumo`), para que um merge com squash gere um commit válido. A descrição do PR repete o corpo e o `BREAKING CHANGE`, se houver.
