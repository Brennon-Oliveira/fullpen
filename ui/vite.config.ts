import { defineConfig } from "vitest/config";

// Porta fixa: o `devUrl` do tauri.conf.json aponta para ela (por isso `strictPort`). Sem plugin
// de cópia de assets: o que o app precisa em tempo de execução entra pelo bundle do Vite.
export default defineConfig({
  clearScreen: false, // não apaga o terminal: a saída do Rust e a do Vite dividem a tela
  server: { port: 1420, strictPort: true },
  build: { target: "es2022" },
  test: {
    environment: "node", // teste que precisa de DOM declara `// @vitest-environment jsdom` no topo
    include: ["src/**/*.test.ts"],
  },
});
