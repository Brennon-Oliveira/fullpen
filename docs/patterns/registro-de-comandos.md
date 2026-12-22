# Registro único de comandos

Menu, paleta de comandos e atalhos saem da **mesma lista**. Assim um atalho não pode divergir do menu, nem um comando aparecer num lugar e faltar em outro.

```ts
// commands.ts
export type Command = {
  id: string;
  label: () => string;          // função: acompanha a troca de idioma
  shortcut?: string;            // "Ctrl+N" (Mod vira Cmd no macOS)
  when?: () => boolean;         // habilitado?
  run: () => void | Promise<void>;
};
defineCommand({ id: "tarefas.nova", label: () => t("tarefas.nova"), shortcut: "Mod+N", run: novaTarefa });
// commands(), runCommand(id), shortcutOf(id)
```

- `menus.ts` descreve a estrutura (rótulos de grupo e ids), nunca atalho nem `run`: o item busca `label` e `shortcutOf` no registro.
- A paleta lista `commands()` filtrando por `when`.
- `keyboard.ts` (`installKeyboard`) lê os atalhos do registro; um único `keydown`.
- Teste do registro: ids únicos, atalhos únicos, todo id de menu existe.
- Comando de módulo (janelas, editor) se registra no boot do módulo, não em `commands.ts`.
