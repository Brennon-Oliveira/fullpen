# Tema e preferências

## Preferências (`prefs.ts`)

`readSetting<T>(key, fallback)`, `writeSetting(key, value)`, `readString`, `writeString`. Todas:

- prefixam a chave com `PREFS_PREFIX` (de `app-info.ts`);
- envolvem `localStorage` em `try/catch` (indisponível em janela privada ou política);
- devolvem o `fallback` quando o valor falta ou não é do tipo esperado.

Nunca `localStorage` direto. Preferência que o Rust precisa conhecer vai para a sessão (core), não para `prefs`.

## Tema (`theme.ts`)

- Preferência: `"system" | "light" | "dark"`, lembrada por `prefs`.
- `isDark()` resolve a preferência (e `matchMedia("(prefers-color-scheme: dark)")` no modo sistema).
- Aplica `data-theme` no `<html>`; `style.css` define os tokens claro e escuro por variável CSS.
- `onThemeChange(cb)` devolve a função de cancelamento; reage à troca manual **e** à mudança do sistema.
- Tudo que depende do tema (editor, gráficos, canvas) assina `onThemeChange` e se refaz. Ler o tema uma vez no boot é defeito.

## Cores

Slots vêm das perguntas iniciais (destaque, neutro base, raio, estilo do escuro). Componente usa `var(--...)`, nunca cor literal.
