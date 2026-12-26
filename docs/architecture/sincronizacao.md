# Sincronização com o Google Drive

Estado: motor, cliente do Drive, login e botão na barra prontos e testados contra um Drive falso; falta o teste com uma conta de verdade e o ID de cliente (ver o passo a passo abaixo). Vale para o FullPen do computador e para o do celular: o que está aqui é o **contrato** entre os dois.

## O que a pessoa vê

- Uma pasta **FullPen** no Meu Drive, criada pelo app. Dentro, as pastas da biblioteca (`pastas.json`) viram pastas do Drive e cada caderno é **um arquivo só**, `<título> [id8].fullpen`, na pasta da biblioteca a que pertence (ou na raiz).
- Dá para **renomear, mover entre pastas, apagar e abrir os PDFs** pelo Drive. O app percebe e acompanha: renomear a pasta muda o título, mover muda a pasta da biblioteca, mandar para a lixeira do Drive manda o caderno para a lixeira do app (30 dias).
- **Não** dá para editar a tinta pelo Drive: ela é um diário binário de traços (`tinta.md`). "Mexer" quer dizer organizar e olhar, não reescrever o conteúdo.
- Sincronização é opcional, ligada em Configurações. Desligada, o app não faz nenhuma chamada de rede.

## Escopo e login

- Escopo `drive.file` (o app só enxerga o que ele mesmo criou; é o escopo que não exige a revisão de segurança do Google e não dá ao app acesso ao resto do Drive). Os arquivos ficam **visíveis** no Drive, não na `appDataFolder`.
- Computador: OAuth de aplicativo instalado, **PKCE** com redirecionamento em `127.0.0.1` numa porta livre, aberto pelo navegador do sistema. O `refresh_token` fica no **Gerenciador de Credenciais do Windows**, nunca em `session.json` nem no repositório.
- Celular: o mesmo projeto do Google Cloud, com um ID de cliente do tipo Android. Mesmo escopo, mesma pasta, mesmo formato.
- O ID de cliente do computador não é segredo de verdade em app instalado, mas só é criado pela pessoa no console do Google Cloud.
- O build de desenvolvimento usa outra pasta raiz (**FullPen (dev)**), para nunca misturar com as notas reais.

## Formato no Drive

```text
FullPen/
  <pasta da biblioteca>/…
    <título> [<id curto>]/
      caderno.json     o mesmo arquivo do disco (versão do formato incluída)
      tinta            o diário (FPTINTA1) como está no disco
      textos           texto digitado
      documento.pdf    cópia do PDF anotado (documento-2.pdf… se houver)
      miniatura        imagem da biblioteca
```

- A identidade do caderno é o `id` dentro de `caderno.json`, **não** o nome da pasta: o nome muda à vontade. `escrita` não sobe (é refeita no aparelho).
- Cada arquivo guarda no Drive `appProperties`: `fullpenId` (uuid), `formato` (`versao` do caderno.json) e `base` (revisão da qual esta cópia partiu).
- A `versao` do caderno mais nova que a do app: o app **não baixa nem sobe** aquele caderno e avisa (mesma regra de `persistencia.md`).

## Como sincroniza

Estado local por caderno em `<dados>/sync/<id>.json`: id das pastas e arquivos no Drive, hash do que foi sincronizado por último e a revisão do Drive.

1. **Mudanças do Drive**: uma rodada a cada 60 s com o app aberto, ao abrir e por "Sincronizar agora"; cada rodada lista os arquivos do app no Drive (`files.list`, sem lixeira). O `changes.list` com `pageToken` fica para quando houver muitos cadernos.
2. **Por arquivo, três lados** (local agora, base da última sincronização, remoto agora):
   - só o local mudou: sobe;
   - só o remoto mudou: baixa para um temporário e troca com `write_atomic`;
   - os dois mudaram: **conflito**.
3. **Conflito nunca perde nada**: o caderno local fica como está e a versão do Drive vira **outro caderno** (novo uuid, título `<título> (conflito 25-12 22:10)`) que aparece na biblioteca. A pessoa junta à mão ou apaga um dos dois. Mesclar traço a traço (a `tinta` é um mapa id → traço) fica para depois: as ids de traço contam por aparelho e colidem entre aparelhos.
4. **Subida**: arquivo grande em envio retomável, sempre com o hash conferido na volta; o app só marca "sincronizado" depois de o Drive confirmar.
5. **Exclusão**: excluir no app manda a pasta para a lixeira do Drive (recuperável lá); lixeira do Drive vira exclusão no app. Nunca apaga definitivamente nada no Drive.
6. **Offline** é o normal: tudo vai para uma fila e o app segue gravando em disco como hoje. Erro de rede, cota e `403 rateLimit` repetem com espera crescente e aparecem como estado ("Sincronizado", "Sincronizando 3…", "Sem conexão", "Drive cheio"), nunca como diálogo.
7. **Primeira vez**: cadernos locais sobem; se a pasta FullPen já tem cadernos (outro aparelho), eles descem. Mesmo `id` dos dois lados é o mesmo caderno.

## O que o `drive.file` deixa fazer no Drive

Fonte: a página "Choose Google Drive API scopes" do Google, que diz que o escopo cobre arquivos que o app cria ou que a pessoa abre com ele (Picker). A documentação **não diz com todas as letras** o que acontece nos casos abaixo; o que está marcado como "provável" é dedução e **precisa de teste com o Drive real** antes de prometermos.

| A pessoa faz no Drive | Funciona? |
|---|---|
| Renomear a pasta ou o arquivo que o app criou | Provável que sim: o acesso é ao arquivo, não ao nome. O app lê o nome novo na listagem de cada rodada |
| Mover para outra pasta | Provável que sim, pelo mesmo motivo. O app lê `parents` e muda a pasta da biblioteca (só testado no Drive falso) |
| Mandar para a lixeira do Drive | Sim: aparece em `changes.list` com `trashed` |
| Substituir um PDF que o app criou (Gerenciar versões) | Provável que sim: continua sendo arquivo do app |
| Editar o `caderno.json` à mão | Dá, mas o app valida o arquivo ao baixar e recusa o que não serve |
| **Colocar à mão um arquivo ou pasta** dentro da pasta FullPen | **Não**: o app não o enxerga, porque não foi ele que criou nem a pessoa o abriu com ele |
| Criar uma pasta nova no Drive para organizar | **Não** vira pasta da biblioteca. Mover um caderno para ela o tira da vista do app? Provável que não (o acesso é ao arquivo), e então ele aparece na raiz da biblioteca |
| Copiar o arquivo de um caderno pelo Drive | A cópia é criada pelo Drive, não pelo app: provavelmente invisível |

Consequência: pastas novas e arquivos soltos pelo Drive não valem. Para a pessoa **criar pastas e importar**, o caminho é pelo app. Alternativas, se quisermos mais: o escopo `drive` completo (restrito, exige a revisão de segurança do Google e dá acesso a todo o Drive; não recomendo) ou o Picker, que concede acesso a um arquivo por vez. Antes de implementar o rastreio de movimentos, **testar os "prováveis" com uma conta de teste**.

## Passo a passo: ID de cliente do Google (só a pessoa faz)

1. Em console.cloud.google.com, criar um projeto "FullPen".
2. APIs e serviços > Biblioteca > ativar **Google Drive API**.
3. Tela de consentimento OAuth: tipo **Externo**, nome FullPen, e-mail de contato; escopo `.../auth/drive.file`; em **Usuários de teste**, a conta Google dela.
4. Credenciais > Criar credenciais > ID do cliente OAuth > tipo **App para computador** (Desktop). Anotar o **ID do cliente** (e o segredo, que no app instalado não é segredo de verdade).
5. Para o celular, criar outro ID do tipo **Android** (nome do pacote e SHA-1 do app).
6. **Atenção:** projeto em modo "Teste" faz o `refresh_token` expirar em **7 dias**. Para uso diário, publicar a tela de consentimento ("Em produção"); com `drive.file` (não sensível) não exige a revisão de segurança do Google.

## Onde mora no código

| O quê | Onde |
|---|---|
| Regras (três lados, conflito, pastas, exclusão, formato do estado) | `crates/core/src/sincronizar/`, sem rede: fala com o trait `Remoto` |
| Cliente do Drive (`cliente.rs`), login PKCE (`oauth.rs`), cofre do token (`cofre.rs`), estado e rodada (`servico.rs`) | `crates/app/src/drive/` |
| Comandos IPC e o fio das rodadas | `crates/app/src/commands/sincronizacao.rs` |
| Estado e botão na barra | `ui/src/sincronizacao.ts`, `menubar.ts` (`setSync`) |
| Testes sem rede | `Remoto` em memória (core) e `drive/fake.rs`, um Drive falso em HTTP (app) |

Decisões do que está pronto:

- O **ID de cliente** entra na compilação por `FULLPEN_GOOGLE_CLIENT_ID` (e `FULLPEN_GOOGLE_CLIENT_SECRET`, que no app instalado não é segredo). Sem ele, o botão nem aparece.
- O `refresh_token` fica no Gerenciador de Credenciais do Windows (serviço `fullpen` ou `fullpen-dev`). Fora do Windows fica só na memória.
- Caderno **aberto em aba** não recebe mudança do Drive (os ids de traço de dois aparelhos podem colidir); o que vai para o Drive segue. Chega quando a aba fecha.
- Subida em uma requisição só (multipart). PDF muito grande pode falhar; envio retomável fica para depois.
- **Arrumação** (`core/src/sincronizar/estrutura.rs`): cada pasta da biblioteca é uma pasta do Drive (`appProperties.fullpenPasta` = uuid; o nome é o da pasta) e cada caderno fica dentro da pasta dele (`<título> [id8].fullpen`). Depois de sincronizar os arquivos, cada rodada compara, campo a campo (nome, pasta mãe), o app (`L`), o Drive (`R`) e o último acordo (`B`, em `sync/estado.json`): só o Drive mudou, o app acompanha (`pastas::renomear/mover/guardar`, `cadernos::renomear`); o app mudou ou os dois, vale o do app e o Drive é ajustado (criar, renomear, mover, lixeira, nessa ordem, mães antes das filhas). Pasta sumida do Drive (lixeira) sai do app se aqui nada mudou nela; o que estava dentro sobe para a mãe. Detalhes: o título gravado no `caderno.json` fica como a pessoa escreveu (o nome no Drive passa por `nome_seguro`, que troca `/ \\ : * ? " < > |` por espaço); o nome do arquivo do caderno **não** é mais regravado quando o `caderno.json` sobe, para um nome mudado no Drive não ser desfeito; pasta com pai que o app não conhece conta como na raiz. Consequência: mandar para a lixeira uma pasta da biblioteca no Drive leva os cadernos dela junto, e eles vão para a lixeira do app (restaurável por 30 dias). Mandar para a lixeira do Drive um caderno funciona como antes.
- Formato para o app de celular: o mesmo. A identidade é `fullpenId` (caderno) e `fullpenPasta` (pasta da biblioteca); o nome e o pai da pasta são só arrumação.

## Fora do primeiro corte

Mesclar traços entre aparelhos, sincronizar `escrita`, várias contas, compartilhar caderno com outra pessoa, editar o PDF pelo Drive.


## Arquivo único por caderno (`.fullpen`)

- O arquivo do caderno é um **ZIP** (deflate, data fixa: o mesmo conteúdo dá sempre os mesmos bytes, então o `md5Checksum` que o Drive devolve na listagem só muda quando o caderno muda) com as partes: `caderno.json`, `tinta`, `textos`, `miniatura`, `documento*.pdf`. `appProperties.fullpenId` = uuid do caderno. O nome do arquivo é o título (nunca um hash): dá para achar e renomear pelo Drive.
- Detectar mudança não baixa nada: o app guarda o checksum do arquivo e o de cada parte (`sync/estado.json`, `pacotes`); só baixa e abre o ZIP se o checksum do Drive mudou. O motor segue decidindo **por parte** (tinta de um lado, título do outro não dá conflito); o adaptador `Pacotes` (`core/src/sincronizar/pacote.rs`) junta as partes de uma rodada e sobe um ZIP por caderno. ZIP ilegível nunca é sobrescrito nem leva o caderno para a lixeira.
- `pastas.json` continua um arquivo simples na raiz.
- **Formato antigo** (uma pasta por caderno com vários arquivos): na primeira leitura, o app monta o `.fullpen` com o conteúdo da pasta, sobe ao lado dela e manda a pasta antiga para a **lixeira do Drive** (recuperável; nada é apagado).
- **Botão**: fica sempre à vista na barra de menus e na barra da biblioteca. Sem login, o clique entra no Google; com login, sincroniza. Botão direito: menu com sincronizar e sair.
