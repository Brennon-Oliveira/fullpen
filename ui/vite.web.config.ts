import { defineConfig } from "vite";

// Versão web do Fullpen: um bundle à parte, sem Tauri. `pnpm run dev:web` e `pnpm run build:web`.
export default defineConfig({
  root: ".",
  base: "./",
  clearScreen: false,
  server: { port: 1421, strictPort: true, open: "/web.html" },
  build: {
    target: "es2022",
    outDir: "dist-web",
    emptyOutDir: true,
    rollupOptions: { input: "web.html" },
  },
});
