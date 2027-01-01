# Site do Fullpen

Página única estática (HTML, CSS e JS puros, sem build), publicada pelo GitHub Pages em `fullpen.branaos.com.br`.

- `index.html`, `style.css`, `script.js`: a página. Fontes Geist e Caveat pelo Google Fonts. Tokens do design system BranaOS, tema Labs.
- As demonstrações (área de escrita, tela infinita, pressão, gestos, diário) são código da página, sem imagem. `img/` tem quatro gravações da interface real (`.mp4` e `.webm` mudos, mais o `.webp` de poster), feitas na nuvem com cadernos de exemplo: o front roda no Vite com a ponte do Tauri simulada e uma caneta com pressão enviada pelo protocolo do Chrome. Só tocam quando aparecem na tela.
- Os botões de baixar (`a.dl`, `script.js`, bloco "baixar") levam ao instalador `_x64-setup.exe` da última versão de `Brennon-Oliveira/fullpen-releases` (API do GitHub); se a API falhar, o link vai para a página da versão. O site diz gratuito e MIT, como decidido; o arquivo `LICENSE` está na raiz.

Testar local: `python3 -m http.server -d site 8000`.

Publicar: `.github/workflows/pages.yml` envia a pasta `site` a cada push na `main` que a toque (Settings > Pages > Source: GitHub Actions; domínio próprio no DNS apontando para o GitHub Pages).

**Versão web (`/app/`)**: o `pages.yml` compila `ui/web.html` (`pnpm --dir ui run build:web`) e a copia para `site/app` antes de enviar; a pasta não existe no repositório (`.gitignore`). Local: `pnpm --dir ui run dev:web`.
