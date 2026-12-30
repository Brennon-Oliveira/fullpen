# Tinta

Como a escrita funciona e por que é assim. A meta é uma só: o traço sai colado na ponta da caneta, não importa o tamanho do caderno. Código em `ui/src/cadernos/`; formato em disco em `crates/core/src/tinta.rs`.

## Da caneta à tela

```
ponteiro -> entrada.ts -> pena.ts -> pintor.ts (canvas molhado) -> documento.ts -> pintor.ts (canvas seco)
            intenção      traço      desenho em andamento          ao terminar     desenho pronto
                                                                        |
                                                                        +-> gravador.ts -> tinta_gravar -> diário
```

| Etapa | O que faz | Por quê |
|---|---|---|
| `entrada.ts` | Lê `pointerrawupdate`; sem ele, `getCoalescedEvents`. Decide entre escrever, apagar, mover e aproximar | Chega na taxa do digitalizador, sem esperar o quadro |
| `pena.ts` | Filtro One Euro em 2D, pressão e velocidade em filtros próprios, Catmull-Rom centrípeta, simplificação ao terminar | Devagar tira o tremor; rápido quase não filtra. O corte sai da velocidade da ponta, não de cada eixo, senão a linha encolhe na curva |
| `pintor.ts` | WebGL2: cada segmento é uma cápsula de dois raios, com a borda calculada por pixel | Nítido em qualquer zoom, sem refazer nada: mover e aproximar só mudam a transformação |
| `editor.ts` | Dois canvas: o seco (papel, PDF, tinta pronta) só redesenha quando muda; o molhado (`desynchronized`) tem só o traço atual | Escrever custa um traço, não o caderno |
| Rastro do sistema | `navigator.ink` quando existe; senão, amostras previstas | O compositor do Windows desenha a ponta antes do quadro do app |

### Regras do pintor

- Os pontos vão para a placa de vídeo **uma vez**. Raio negativo marca "daqui não sai segmento": fim de traço ou traço escondido. Apagar é virar o sinal, não reenviar o lote.
- Cada pixel da borda é pintado só pelo segmento mais próximo (o shader lê os vizinhos). Sem isso, a borda suavizada pintada duas vezes deixa um nó em cada emenda.
- Posições são relativas à origem do lote, e o deslocamento até a câmera é feito em 64 bits: longe do centro a tinta não treme.
- A ordem de desenho é a da id do traço.
- `corNaTela` (`ferramentas.ts`) repete a conta de cor do shader para o tema escuro. Mudou um, mude o outro.

### Palma e gestos

Com a caneta tocando, pairando ou recém-afastada (500 ms), toque é palma. Se o dedo escreve, o segundo dedo desfaz o risco e vira gesto de zoom.

**Cadeado "Só a caneta"** (`soCaneta`, barra e menu Ferramentas; vale também onde "Desenhar com o dedo" está ligado): o dedo não escreve, um dedo sozinho não move a folha e contato largo (mais de 30 px, a palma) é ignorado; só dois dedos ainda movem e aproximam. A mão tem vários contatos: mais de dois toques juntos viram "mão" e nada vale até todos saírem da tela (nem os dois que sobram), e o gesto de dois dedos só começa 120 ms depois do último toque novo, porque a palma chega aos poucos. O botão lateral conta se estiver apertado ao tocar, se foi visto apertado até 300 ms antes com a caneta no ar (no Samsung o botão chega no ar como `buttons` 1 com pressão 0; no toque ele não se distingue do contato) ou se for apertado com a caneta já na folha (o traço até ali fica e daí em diante apaga). Menu "mais" > "Diagnóstico da caneta" mostra o que o sistema entrega a cada evento (`button`, `buttons`), para investigar um aparelho novo. A caneta segue igual: ponta escreve, ponta de trás ou botão lateral apagam enquanto apertados (como a S Pen).

### Cursor

`cursor.ts` gera uma bolinha do tamanho e da cor da ponta e a entrega como **cursor do sistema** (imagem na propriedade CSS `cursor`). Um elemento da página seguindo o ponteiro andaria atrás da caneta. O tamanho acompanha o zoom, entre 5 e 120 px.

### Formas

Ligadas por padrão; o botão da barra e o comando `folha.formas` desligam.

- **Segurar:** com a caneta parada por 450 ms (tremor de até 5 px não conta), `formas.ts` compara o desenho com reta, polígono de até seis lados e elipse, e troca o traço na hora. Sem subir a caneta, a reta gira pela ponta e as outras formas mudam de tamanho. O que não se parece com nada fica como foi escrito.
- **Sem segurar:** só a reta comprida (120 px na tela) e já bem reta é endireitada. O limite existe para não mexer em letra.
- A forma é gravada como um traço comum: apaga, move e muda de cor como os outros, e o formato em disco não mudou.

#### Ferramenta de formas

A ferramenta `forma` (oitava da barra, atalho 8; clicar de novo abre o painel com o tipo, a proporção e o tamanho) cria a forma por arrasto, sem reconhecer nada: círculo ou elipse, retângulo, triângulo, losango, reta e seta. `formaDoArrasto` (em `formas.ts`, puro) devolve a mesma `Forma` do reconhecimento: as fechadas ocupam o retângulo entre onde a caneta encostou e a ponta; a reta e a seta vão de um ponto ao outro (a seta é um `caminho`: haste, ponta e volta). Proporção igual (opção do painel ou Shift apertado) dá círculo e quadrado e encaixa reta e seta de 15 em 15 graus. A tinta é a da última caneta (cor e tamanho), sem pressão (`moldeDaForma`). A forma aparece e cresce com a ponta e, ao soltar, vira um traço comum numa só edição (um passo no desfazer); um toque sem arrastar não deixa nada. Não há ajuste da forma depois de solta além do que já vale para um traço (mover, mudar a cor).

### Borracha

Apaga só o trecho por onde passa (`corte.ts`). Cada segmento do traço é cortado onde a borracha encosta, e os pedaços que sobram viram traços comuns; o maior fica com a id do original e, com ela, com o lugar na ordem de desenho. O corte considera a espessura do traço, para que a ponta redonda do pedaço encoste na borda da borracha sem invadir o que foi apagado. Sobra mais curta que a própria espessura some.

Durante o gesto o traço original fica escondido e os pedaços são desenhados soltos; só ao erguer a caneta entra **uma** edição, então um desfazer devolve tudo. O comando `folha.apaga-inteiro` volta ao modo que leva o traço todo. O tamanho é um diâmetro em px de tela, igual em qualquer zoom. A borracha não apaga texto digitado: esse sai pela seleção.

### Cursor e laço

São as duas ferramentas que selecionam (`seleciona` em `ferramentas.ts`); trocar por outra solta a seleção. O que decide o que foi pego está em `selecao.ts`, sem DOM.

O **cursor** (tecla `V`) usa a seta do sistema, e a de mover sobre o que dá para arrastar.

- Clicar pega o que está sob a ponta, pelo caminho do traço e não pela caixa. A tinta ganha do texto digitado, e os dois ganham do marca-texto.
- Arrastar um item o leva no mesmo gesto, selecionado ou não. Menos de `TREMOR` px não tira nada do lugar.
- Dois cliques num traço pegam a **linha escrita** (`linhaDe`): os vizinhos na mesma altura, até um vão de uma letra e meia. Num texto digitado, abrem a edição.
- Arrastar no vazio seleciona uma área. Shift soma, e tira o que já estava.

O dedo continua movendo a tela, salvo com "Desenhar com o dedo".

### Opções da ferramenta

Clicar na ferramenta que já está na mão abre as opções dela (`opcoes.ts`, comando `folha.opcoes`); o número na barra abre o mesmo painel. **O que fica na barra** é o que se troca no meio da escrita: ferramenta, cor, tamanho atual, favoritas. O que se ajusta de vez em quando fica no painel. O cursor e o laço não têm o que ajustar. **Outra cor** (o círculo colorido ao fim das cores da barra) abre o seletor próprio (`seletor-cor.ts`, contas em `cor-hsv.ts`): roda de matiz com um quadrado de saturação e brilho dentro, já aberto na cor em uso, com código hex e a cor anterior ao lado; a cor é aplicada ao soltar o dedo ou confirmar o código, não a cada movimento. Substitui o `<input type=color>` do sistema.

- **Tamanho de 1 a 100** (`ferramentas.ts`): cada número é a mesma proporção maior que o anterior, porque entre os finos pouco muda muito. Grava-se a largura, não o número: mudar a faixa não muda os traços nem as escolhas. O texto usa o tamanho da letra, de 8 a 120.
- **Efeito da pressão** (`Estilo.pressao`, por caneta): quanto a força muda o traço. Em 0 ele é igual do começo ao fim; em 50 é o traço de sempre.
- **Força para engrossar** (`comFirmeza`, para todas as canetas): curva aplicada à pressão que chega da caneta, antes do filtro. É da mão da pessoa, não da caneta.
- **Favoritas**: até oito, cada uma com caneta, cor, tamanho e efeito da pressão. A estrela do painel guarda e tira; na barra, o botão direito tira.

As escolhas são lidas campo a campo (`lerEscolhas`): o que falta ou não serve fica no padrão, e o resto se mantém.

### Texto digitado

Com a ferramenta de texto, tocar no vazio começa um texto e tocar num existente continua ele. `textos.ts` tem as contas, `camada-textos.ts` mostra.

- É DOM, entre a tinta gravada e o traço ativo: o navegador quebra linha, põe acento e cuida do cursor. O zoom vai por `transform`, com o tamanho da letra em unidades do mundo, para a quebra não mudar com ele. A miniatura redesenha em canvas, com quebra própria (`quebrar`).
- Enquanto se digita, `rascunhar` leva o texto ao disco sem entrar no desfazer; ao terminar entra **uma** edição. Texto vazio some.
- Mudar tamanho, peso ou cor com um texto aberto muda o texto. O foco pode ir ao painel e à barra sem fechá-lo.
- O laço e a área do cursor pegam o texto pelo centro. A folha excluída leva os textos dela.

### Rabiscar apaga

`rabisco.ts`: ao terminar, o traço é um rabisco se vai e volta pelo menos quatro vezes, com as passadas juntas, **e** cruza três ou mais vezes a tinta que está embaixo. As passadas juntas o separam da letra cursiva, que também inverte muito, mas anda para o lado. Cruzar só marca-texto não conta: escrever sobre ele é o uso normal. Sai todo traço com metade ou mais do comprimento sob o rabisco. O marca-texto nunca apaga.

Rabisco e reta solta são decisões do app que a pessoa não viu antes. Por isso entram como uma **segunda** edição: um desfazer devolve o que a mão fez, com o rabisco junto.

## Três tipos de caderno

Ao criar, a pessoa escolhe (`novo-caderno.ts`), e o tipo fica em `Caderno.tipo`:

| Tipo | O que é | Como é guardado |
|---|---|---|
| `folhas` | Páginas (A4 ao criar; do tamanho da origem, num PDF ou nota) em coluna | `paginas`, uma entrada por folha |
| `rolagem` | Uma folha de largura fixa que não acaba para baixo | sem `paginas`; a interface usa `FOLHA_SEM_FIM` |
| `infinita` | Espaço livre para todos os lados | sem `paginas` |

`navegacao.ts` diz até onde a câmera vai (o que cabe fica no centro, o que não cabe para na borda) e não conhece o DOM. A tela infinita não tem limite.

**Folhas que nascem e somem.** Puxar 160 px além do fim cria uma folha; chegar ao fim ou a inércia, sozinhas, não. Depois de uma página de PDF nada nasce ao rolar: só pelo comando `folha.acrescentar`. Ao sair do caderno, as folhas vazias do fim são retiradas. A tinta nunca fica além da última folha: importar, desfazer e refazer acrescentam as que faltarem.

**Excluir uma folha** (comando `folha.excluir`, de qualquer lugar do caderno). Vazia, sai na hora; com escrita ou página de PDF, só depois de confirmar. O traço é da folha em que está o meio dele (`ladoDaFolha`). As folhas seguintes sobem, e a escrita delas é regravada no lugar novo. É uma edição só no `Documento`, que leva a lista de folhas de antes: desfazer traz folha e escrita juntas. Página de PDF guarda `fonte` a partir daí, porque o número da folha deixa de dizer de onde ela vem. No disco, a tinta vai antes da lista (`sessao.ts`): uma queda entre as duas gravações deixa uma folha a mais no fim, e nenhum traço se perde. A cópia do PDF continua inteira.

**Uma folha por vez** (`Caderno.lateral`, comando `folha.lateral`). É só outro jeito de desenhar: a tinta continua gravada com as folhas em coluna. A câmera é a da folha da vez, e cada vizinha é pintada com a câmera deslocada por `vizinha`, recortada na folha dela. Trocar a folha da vez soma o mesmo deslocamento à câmera, e nada se mexe na tela. O traço é preso à folha em que começou; sem isso, passar da borda de baixo escreveria no alto da próxima. **Mover a seleção** é o contrário: a ponta pode passar às vizinhas. Ao entrar numa vizinha à vista, ou esperar 600 ms na borda da tela, ela vira a folha da vez (a câmera vai até ela) sem a seleção sair da mão; o centro da seleção nunca sai da folha da vez (`prenderNaFolha`), para não cair no vão entre folhas. A roda junta o gesto até valer uma passada (`Roda`), porque um touchpad manda dezenas de eventos por gesto. Com zoom, passar da borda rolando chega ao começo da próxima folha ou ao fim da anterior, sem mudar a parte da largura que se vê (`chegarRolando`); PageUp e PageDown vão sempre ao começo.

**Papel.** `papel` e `cor` são do caderno; a folha guarda o próprio papel só quando é diferente (nota importada com folhas misturadas). Trocar o papel vale para todas. A pauta usa as medidas da folha pautada do Samsung Notes, em frações da largura (`linhasDaFolha` em `paginas.ts`), para que a letra importada caia sobre as linhas. `cor` é `branca`, `escura` ou `tema`; com PDF é sempre branca, porque a tinta não pode ser clareada sobre a página.

## PDF

`crates/app/src/pdf.rs` usa `Windows.Data.Pdf`, a API do sistema: nada a distribuir junto e atualizada pelo Windows. `camada-pdf.ts` mostra uma imagem de base por página e, por cima, blocos nítidos de 512 px só do que está à vista (até 3 pedidos em voo, 160 texturas guardadas). Pedido que saiu da tela antes de começar é descartado.

O caderno guarda uma **cópia** do PDF; o original nunca é tocado. Abrir o mesmo arquivo de novo (mesmo conteúdo) reabre o caderno que já existe. A exceção é a nota importada antes de haver folhas, que ficou como tela infinita: ela é importada de novo, e o caderno antigo continua na biblioteca, porque pode ter escrita feita depois (`achar_por_origem`).

## Importar

`caderno_importar` recebe um caminho e decide pelo conteúdo: `%PDF` abre um caderno sobre o PDF, `PK` é uma nota do Samsung Notes (`.sdocx`). Botão, menu, atalho, arrastar e "Abrir com" passam pelo mesmo lugar (`abrirArquivos` em `tela.ts`).

O leitor é próprio (`crates/core/src/sdocx/`), feito a partir de documentação de licença MIT e conferido com notas reais. O crate `sdocx` do crates.io é GPL: não o use nem copie dele. O formato está descrito nos comentários de `pagina.rs` e `mod.rs`. O que mais engana nele:

- Os campos de bandeiras têm tamanho variável, e a posição do bloco do traço vem escrita no objeto. Ler em posição fixa perde a cor.
- Cor ausente é preto.
- A caixa do traço é gravada à parte dos pontos e serve de prova: se não bate, o traço é recusado e contado, em vez de sair torto. Nas retas endireitadas a caixa fica deitada e o giro vem num campo próprio.
- Com rolagem contínua, uma folha só carrega todas as páginas do PDF, e uma nota pode ter mais de um PDF.

`importar.rs` converte. Sem PDF, a nota vira um caderno de `folhas`, ou de `rolagem` se for uma folha só, com o dobro da largura ou mais de altura. Com PDF, cada página vira uma página do caderno (`fonte` diz de qual arquivo e página), e folha inserida entre elas fica `branca`. A tinta já é gravada no lugar final, por isso `dispor` existe igual em `cadernos.rs` e `paginas.ts`: mudou um, mude o outro (os dois testes usam os mesmos números).

A espessura do tinteiro segue a curva medida contra as miniaturas do próprio Samsung Notes. Tinta clara de papel escuro tem a claridade invertida, para aparecer no papel claro.

O papel vem junto: a folha pautada de fábrica (bit 9 das propriedades da folha) vira `pautado`, e papel claro vira branco, que é como o Samsung Notes o mostra, embora guarde um cinza. Folha com outro modelo entra lisa e é contada em `Fora.modelos`.

Não vêm: texto digitado, imagens e áudio. Objetos que não são tinta, traços ilegíveis, folhas ausentes e PDFs que não abrem são contados em `Fora`, e a interface avisa. O texto do corpo da nota não é detectado, portanto não gera aviso.

Para conferir com notas de verdade (só mostra contagens): `FULLPEN_AMOSTRAS=<pasta com .sdocx> cargo test --release -p fullpen-core -- --ignored --nocapture amostras`.

## Ler a escrita: pesquisar e converter

Quem reconhece é o próprio Windows (`Windows.UI.Input.Inking.Analysis.InkAnalyzer`): sem rede e sem nada a distribuir junto. Sem um reconhecedor instalado, só os títulos são pesquisados e a interface avisa.

**Em segundo plano** (`crates/app/src/escrita.rs`): um fio só passa pelos cadernos atrasados ao abrir o app e pelos que mudam depois. Ele espera 2,5 s sem traço novo, inclusive entre um bloco e outro, porque reconhecer ocupa o processador. Ao terminar um caderno, emite `escrita-lida`.

**Em blocos** (`crates/core/src/escrita.rs`): a tinta é cortada numa grade fixa de 400 unidades de altura, sem partir linha, e cada bloco guarda a marca dos traços que tinha. Numa edição só o bloco mexido é relido. Medido com uma nota de 3.480 traços: 9 s para ler tudo, menos de 1 s por bloco, com a mesma qualidade de ler de uma vez.

O que o reconhecedor exige, descoberto medindo:

- Os traços vão na **ordem em que foram escritos**. Ordenados por posição, a leitura piora muito e demora mais.
- O tamanho da letra importa: a 1/10 ou 12 vezes o comum, a leitura se perde. `escala_de_leitura` traz a letra para o tamanho comum.
- O **idioma é o do teclado ativo no fio** que cria o analisador. Por isso cada leitura roda num fio novo, que nasce no idioma padrão do Windows: com um teclado russo ligado na janela, a nota inteira sairia em cirílico.
- O marca-texto fica de fora.

**A pesquisa** ignora maiúsculas, acentos e pontuação, e aceita pedaço de palavra. Como a leitura erra, valem também as outras leituras que o Windows sugere para cada palavra e, em termos de 5 letras ou mais, uma ou duas letras diferentes (`parecido`). Número só casa exato: trocar um algarismo é outro valor.

**Na tela**: `pesquisa.ts` (biblioteca), `localizar.ts` (dentro do caderno, com o trecho realçado na `.moldura`) e `converter.ts` (seleção, conferir e copiar). A conversão não muda a página.

O texto digitado entra na pesquisa direto, sem passar pelo reconhecedor.

## Exportar

`crates/core/src/exportar/` monta um PDF, sempre a partir do disco (a interface grava antes). A **imagem é esse mesmo PDF desenhado** pelo Windows (`crates/app/src/imagem.rs`), para os dois saírem iguais.

- **A página do PDF original entra embutida**, como estava: texto selecionável e em vetor. Se ela não puder ser embutida (protegida, danificada), vira imagem, e a tinta segue em vetor.
- **Tinta em vetor.** O PDF só tem linha de espessura fixa: `tracos.rs` corta o traço em trechos em que ela quase não muda. O lápis, transparente, vai num preenchimento só, senão as emendas escureceriam; o grão dele não sai. O marca-texto escurece o que está embaixo, como na tela.
- **Texto digitado** com as fontes do sistema, e a mesma quebra de linha de `quebrar`.
- **Folhas**: uma página cada, do tamanho dela, sem as em branco do fim. A imagem é só da folha à vista. O que está fora das folhas não entra, e a interface avisa.
- **Rolagem**: no PDF, cortada em A4 no vão entre as linhas escritas (`cortar`); na imagem, inteira, até 12.000 unidades.
- **Tela infinita**: uma página em volta do que há nela.
- O papel escuro sai escuro; "seguir o tema" sai claro.

Repetem contas da interface, e mudam juntas: `cor_no_papel` (`corNaTela`), `cor_da_marca` (shader), `pauta_da_folha` (`linhasDaFolha`) e `quebrar`.

`Windows.Data.Pdf` multiplica o tamanho pedido pela escala da tela. Os blocos da folha só ficam mais nítidos; a imagem exportada é reduzida ao tamanho certo (`reduzir`).

Ele também escurece os degradês dos emoji (`COLR` versão 1): para a imagem, `cores_chapadas` deixa a fonte só com as camadas de cor lisa. O PDF leva o emoji completo.

A janela "Salvar como" é aberta pelo Rust: o caminho não passa pela interface.

## Pastas

`<dados>/pastas.json` (`crates/core/src/pastas.rs`) tem a lista de pastas e em qual está cada caderno. É só arrumação: nada muda de lugar no disco, mover não conta como edição, e excluir uma pasta passa o que havia nela para a de cima. Quem aponta para uma pasta que não existe aparece na raiz. Ilegível, vira `pastas.corrupt` e os cadernos aparecem todos na raiz.

O caderno criado ou importado com uma pasta à vista fica nela. A pesquisa vale para todos os cadernos, em qualquer pasta, mostra onde cada um está e acha também as pastas pelo nome (`procurarPastas`).

## Em disco

Uma pasta por caderno em `<dados>/cadernos/<id>/`: `caderno.json`, `tinta`, `documento.pdf` (e `documento-2.pdf`... se a nota importada tinha mais de um) e `miniatura`. `textos` guarda o texto digitado em JSON com `version`, gravado inteiro por `write_atomic` (são poucos bytes); ilegível, vira `textos.corrupt` e a tinta abre do mesmo jeito. Há também `escrita`, o texto lido da tinta: é derivado, e pode ser apagado que o app o refaz.

**`tinta` é a exceção à regra de `write_atomic`.** É um diário só com acréscimos: regravar o caderno a cada traço custaria cada vez mais. Cada registro tem tamanho e CRC; uma queda no meio só perde a cauda, a leitura para no primeiro registro inválido, guarda o arquivo defeituoso como `.corrupt` e reescreve o limpo com `write_atomic`. O formato está descrito no topo de `tinta.rs` e tem o par em `traco.ts`: mudou um, mude o outro e a assinatura `FPTINTA1`.

`gravador.ts` junta as mudanças por 250 ms, manda um lote por vez e tenta de novo o que falhar. Fechar a janela espera a gravação e pergunta antes de perder algo (`encerrar.ts`).

Excluir move para a lixeira; o app apaga de vez depois de 30 dias.

## Um caderno, uma aba

Duas abas com o mesmo caderno gravariam por cima uma da outra. `caderno_focar` procura a janela que já o mostra e a traz para a frente.

## De onde vieram as decisões

O Samsung Notes para Windows (4.3) foi estudado como referência, por nomes de módulos, importações e exportações. Ficaram os princípios, com código próprio: camada separada de baixa latência para o traço ativo, predição, rejeição de palma, históricos reamostrados, suavização da posição separada da largura e tinta por instâncias com borda no fragment shader.

## Dependências que entraram por causa disto

| Crate | Uso |
|---|---|
| `windows` | `Windows.Data.Pdf` e o reconhecedor de escrita; mesma versão que o Tauri já traz |
| `windows-collections` | As listas que essa API recebe; já vinha com `windows` |
| `crc32fast` | Integridade do diário |
| `zip` | Abrir o `.sdocx`; o atualizador do Tauri já o traz |
| `krilla` | Escrever o PDF exportado, embutindo as páginas do original |
| `rustybuzz` | Medir o texto digitado como o navegador; é o que o `krilla` usa |
| `png` | Comprimir a imagem exportada; já vem com o `krilla` |
| `tauri-plugin-dialog` | Escolher o que importar e onde exportar; chamado só pelo Rust, sem permissão em `capabilities/` |

## Ainda não existe

Contas e fórmulas escritas à mão, trocar a letra por texto na própria página, mudar o tamanho da seleção e nível de detalhe para cadernos muito maiores que os já medidos.
