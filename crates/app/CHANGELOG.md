# Histórico de versões

Uma seção por versão, da mais nova para a mais antiga, no formato `## x.y.z · aaaa-mm-dd` (a data é opcional). A versão nova entra no topo. O app embute este arquivo.

## 0.3.3 · 2026-12-29

### Novidades

- Seletor de cor com roda de matiz: abre já na cor que está em uso e deixa escolher qualquer cor.

### Correções

- Com o cadeado "Só a caneta" ligado, a palma da mão encostada não dispara mais zoom nem arraste de dois dedos.
- No modo páginas em alguns tablets Android, o fundo atrás das páginas aparecia preto, com um quadrado claro no canto inferior esquerdo ao dar zoom. Agora o fundo fica certo em toda a tela.

## 0.3.2 · 2026-12-27

### Correções

- No Android com S Pen, o botão lateral agora apaga: aperte o botão ao encostar e a caneta vira borracha até você levantá-la, mesmo que solte o botão no meio.

### Melhorias

- Novo "Diagnóstico da caneta" no menu "mais" da barra, que mostra o que o aparelho entrega a cada toque da caneta.

## 0.3.1 · 2026-12-26

### Correções

- Na caneta, o botão lateral agora apaga também quando é apertado com a caneta no ar um instante antes do toque ou depois de encostar na folha.

### Melhorias

- Novo "Diagnóstico da caneta" no menu "mais" da barra: mostra o que o aparelho entrega a cada toque da caneta, para ajudar a resolver problemas com o botão lateral.

## 0.3.0 · 2026-12-26

### Novidades

- Cadeado "Só a caneta" na barra de ferramentas: ligado, o dedo e a palma da mão não riscam nem movem a folha, e só a caneta escreve. Dois dedos ainda movem e dão zoom.
- Na vista lateral, arraste a seleção até a borda da folha, espere um instante, e ela passa para a folha ao lado.

## 0.2.3 · 2026-12-26

### Correções

- No celular, o login do Drive falhava depois de você aprovar no Google, porque o app não conseguia validar a conexão segura. Agora usa os certificados do próprio Android.
- Se o login falhar, o aviso diz em que etapa parou e por quê.

## 0.2.2 · 2026-12-26

### Correções

- No celular, o botão "Entrar no Drive" não abria o navegador e mostrava um erro. Agora abre a tela de login do Google.
- No celular, os avisos não ficam mais atrás da barra de navegação do Android.

## 0.2.1 · 2026-12-26

### Correções

- O login do Google voltava "invalid_client" no computador e no celular: os IDs de cliente embutidos no instalador e no APK estavam errados. A versão agora confere os IDs antes de compilar.

## 0.2.0 · 2026-12-26

### Novidades

- Fullpen para celular (Android): os mesmos cadernos, com caneta ou dedo, no APK que sai junto de cada versão.
- Sincronização com o Google Drive no computador e no celular: cada caderno vira um arquivo `.fullpen` na pasta FullPen do seu Drive, e as pastas da biblioteca viram pastas lá. Se o mesmo caderno mudar nos dois lugares, a versão do Drive vira uma cópia "(conflito)" e nada se perde.
- A barra de ferramentas da folha pode ser arrastada para qualquer borda ou ficar flutuante, e dá para escolher quais itens aparecem ("···" > "Personalizar a barra…").

### Melhorias

- No celular, o menu abre em um botão só, com submenus que cabem na tela.
- O botão de sincronizar aparece sempre: entra na conta Google se você ainda não entrou e sincroniza se já entrou.

## 0.1.1 · 2026-12-25

### Melhorias

- Ícone novo: a caneta com a ponta em lima sobre o papel pontilhado, no aplicativo e na página de divulgação.

## 0.1.0

### Novidades

- Primeira versão.
