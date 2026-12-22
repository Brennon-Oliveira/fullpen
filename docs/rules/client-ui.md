# Interface (`ui/`)

TypeScript sem framework, Vite, Biome. A UI só desenha, reage e chama a ponte; regra de negócio mora no `core`.

## Ações: um registro só

- Toda ação do usuário (item de menu, entrada da paleta, atalho) é um comando de `ui/src/commands.ts`: `defineCommand({ id, label: () => string, shortcut?, when?, run })`.
- Menu (`menus.ts`), paleta e `keyboard.ts` **derivam** do registro. Nunca escreva atalho em `keydown` solto nem item de menu com texto próprio.
- `label` é função: o texto precisa ser calculado na hora de exibir, para acompanhar troca de idioma sem recarregar.
- Atalho repetido entre dois comandos é erro: o teste do registro falha.

## Chamar o Rust

- Só por `api.ts` (um método por comando, tipos escritos à mão espelhando o Rust). Nunca `invoke` direto em tela.
- Falha chega como `IpcError` (`{ code, params? }`); trate com `isIpcError`. Nunca exiba `String(err)`.

## Preferências e tema

- Só por `readSetting`/`writeSetting`/`readString`/`writeString` de `prefs.ts`: já tratam `localStorage` indisponível e usam o prefixo do app. Nunca `localStorage` direto.
- Tema: `getThemePreference`/`setThemePreference`/`onThemeChange` de `theme.ts` (claro, escuro, sistema). Quem desenha algo que depende do tema assina `onThemeChange` e se refaz; ler `isDark()` uma vez no boot é defeito.
- Cor, raio e fonte vêm de variáveis CSS (`style.css`); nunca cor literal em componente.

## Estrutura

- Um assunto por arquivo; arquivo passou de umas 300 linhas, divida por assunto. `main.ts` só chama `boot()`.
- Lógica pura (cálculo, formatação, estado) em módulo separado da manipulação do DOM, para testar sem DOM.
- Texto de UI em português, com acentuação correta, só por `t(chave)` a partir de `textos.json`.
- Janelas, grade e arrasto vivem no módulo de janelas; não duplique lógica de janela em tela.

## Segurança

- Nada de `innerHTML` com dado do usuário; use `textContent` ou nós criados.
- URL externa só por `open_url` (lista de esquemas no Rust).
- CSP restritiva: nada de script ou estilo embutido novo sem entender a origem bloqueada.

## Qualidade

`pnpm --dir ui run lint`, `typecheck` e `test` verdes antes de concluir. Biome formata; não discuta estilo, rode `pnpm --dir ui run lint -- --write`.
