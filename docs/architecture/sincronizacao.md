# Sincronização com o Google Drive

Rascunho de desenho (ainda sem código). Vale para o FullPen do computador e para o do celular: o que está aqui é o **contrato** entre os dois.

## O que a pessoa vê

- Uma pasta **FullPen** no Meu Drive, criada pelo app. Dentro, as pastas da biblioteca (`pastas.json`) viram pastas do Drive e cada caderno é uma pasta com o título dele.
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
      tinta            o diário compactado (FPTINTA1, sem registros mortos)
      textos           texto digitado
      documento.pdf    cópia do PDF anotado (documento-2.pdf… se houver)
      miniatura        imagem da biblioteca
```

- A identidade do caderno é o `id` dentro de `caderno.json`, **não** o nome da pasta: o nome muda à vontade. `escrita` não sobe (é refeita no aparelho).
- Cada arquivo guarda no Drive `appProperties`: `fullpenId` (uuid), `formato` (`versao` do caderno.json) e `base` (revisão da qual esta cópia partiu).
- A `versao` do caderno mais nova que a do app: o app **não baixa nem sobe** aquele caderno e avisa (mesma regra de `persistencia.md`).

## Como sincroniza

Estado local por caderno em `<dados>/sync/<id>.json`: id das pastas e arquivos no Drive, hash do que foi sincronizado por último e a revisão do Drive.

1. **Mudanças do Drive**: `changes.list` com `pageToken` guardado (mais barato que varrer). A cada 60 s com a janela em foco, ao abrir, ao focar e depois de gravar (2,5 s sem traço novo, como a leitura da escrita).
2. **Por arquivo, três lados** (local agora, base da última sincronização, remoto agora):
   - só o local mudou: sobe;
   - só o remoto mudou: baixa para um temporário e troca com `write_atomic`;
   - os dois mudaram: **conflito**.
3. **Conflito nunca perde nada**: o caderno local fica como está e a versão do Drive vira **outro caderno** (novo uuid, título `<título> (conflito 25-12 22:10)`) que aparece na biblioteca. A pessoa junta à mão ou apaga um dos dois. Mesclar traço a traço (a `tinta` é um mapa id → traço) fica para depois: as ids de traço contam por aparelho e colidem entre aparelhos.
4. **Subida**: arquivo grande em envio retomável, sempre com o hash conferido na volta; o app só marca "sincronizado" depois de o Drive confirmar.
5. **Exclusão**: excluir no app manda a pasta para a lixeira do Drive (recuperável lá); lixeira do Drive vira exclusão no app. Nunca apaga definitivamente nada no Drive.
6. **Offline** é o normal: tudo vai para uma fila e o app segue gravando em disco como hoje. Erro de rede, cota e `403 rateLimit` repetem com espera crescente e aparecem como estado ("Sincronizado", "Sincronizando 3…", "Sem conexão", "Drive cheio"), nunca como diálogo.
7. **Primeira vez**: cadernos locais sobem; se a pasta FullPen já tem cadernos (outro aparelho), eles descem. Mesmo `id` dos dois lados é o mesmo caderno.

## Onde mora no código

| O quê | Onde |
|---|---|
| Regras (três lados, conflito, fila, formato do estado) | `crates/core/src/sincronizar/`, sem rede: fala com o trait `Remoto` |
| Cliente do Drive e login | `crates/app/src/drive/` (implementa `Remoto`) |
| Comandos IPC | `crates/app/src/commands/sincronizacao.rs` |
| Estado e botão na barra | `ui/src/sincronizacao.ts` |
| Teste sem rede | um `Remoto` em pasta local, nos testes do core |

## Fora do primeiro corte

Mesclar traços entre aparelhos, sincronizar `escrita`, várias contas, compartilhar caderno com outra pessoa, editar o PDF pelo Drive.
