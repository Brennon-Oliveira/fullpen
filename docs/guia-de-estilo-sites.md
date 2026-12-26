# Guia de estilo dos sites da família Full

FullPad, FullWriter e FullPen têm sites diferentes de propósito: cada um tem a sua demonstração, os seus botões e o seu clima. O que é comum está aqui. Quem mexer em um site deve manter estas regras e, se mudar uma delas, mudar nos três.

## O que é igual nos três

1. **Cabeçalho** (`labs-site.css` e `labs-site.js`, copiados sem edição para cada `site/`; o script vai no `<head>` para aplicar o tema salvo antes de a página aparecer). Barra fixa de 68 px, em três faixas: marca à esquerda (ícone do app, nome e o cursor piscando em lima), links das seções **centralizados**, e à direita as ações: um botão de tema que abre um popover com Labs (escuro), Papel (claro) e Alto contraste, e o botão lima "Baixar". O que muda por site é só a lista de links e a marca. No celular os links viram um menu (hambúrguer) com o mesmo botão.
2. **Rodapé**: quatro colunas. Marca com a frase "Um projeto da BranaOS Labs. Gratuito, código aberto sob licença MIT."; os links do próprio app; "Projeto" (GitHub, Versões, Contato e, onde houver, Privacidade e Termos); "Família Full" (FullPad, FullWriter, FullPen, com o site atual marcado). Linha final com `branaos/labs` e o e-mail de contato.
3. **Paleta Labs, tema escuro por padrão**: fundo `#0e0f14`, superfície `#1c1e26`, texto `#f4f4f1`, texto secundário `#a3a7b5`, borda `#2a2d38`, destaque lima `#c8f25a` (texto sobre ele em `#0e0f14`), link `#8b9bff`. Lima é o único ponto de cor por composição. Papel e Alto contraste são escolhas do popover nos três sites (guardadas em `localStorage` com a chave `lb-theme`); abrem sempre no Labs. As janelas do app mostradas nas páginas ficam escuras em qualquer tema, porque mostram o editor.
4. **Tipografia**: Geist para interface e títulos (600, espaçamento negativo), Geist Mono para rótulos e dados. Fontes serifadas só dentro de trechos de ficção.
5. **Medidas**: conteúdo de até 1200 px com 24 px de margem; raios 6, 12 e 16; espaço entre seções de 96 a 128 px.
6. **Movimento**: só `transform` e `opacity`, curva `cubic-bezier(.22,.8,.24,1)`; com "reduzir movimento" tudo para.
7. **Texto**: português com acentuação, sem travessão, sem depoimento nem número inventado.

## O que cada site decide

Botões da página, ilustrações, o herói, o fundo (malha, pontilhado, grade) e a estrutura das seções. O FullPen mantém o fundo pontilhado e o FullWriter o manuscrito, por exemplo.

## Como aplicar uma mudança do cabeçalho ou do rodapé

Cada site define os valores dos três temas nos próprios tokens (`--surface`, `--ink`, `--accent`…). Edite `labs-site.css` em um repositório, copie o mesmo arquivo para os outros dois e repita o HTML do cabeçalho e do rodapé (a estrutura está em cada `index.html`). Não troque as classes `lb-*`.
