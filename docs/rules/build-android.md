# Build de Android (celular)

O Fullpen do celular é o **mesmo app**: o mesmo `core`, os mesmos comandos IPC e a mesma interface, empacotados pelo Tauri 2 mobile. O que é só do computador (várias janelas, instância única, atualizador, atalho global, Windows ink e PDF do sistema) fica atrás de `#[cfg(desktop)]` / `cfg(windows)`; no celular a interface sobe como `body.movel` (`ui/src/movel.ts`).

## Pré-condições

- Rust com os alvos Android (`rustup target add aarch64-linux-android`; o `cargo tauri android init` instala os outros).
- JDK 17+, Android SDK (`platforms;android-35`, `build-tools;35.0.0`, `platform-tools`) e NDK (`ndk;27.2.12479018`).
- `ANDROID_HOME` e `NDK_HOME` (ou `ANDROID_NDK_HOME`) apontando para eles; `cargo-tauri` major 2.

## Comandos

```sh
cd crates/app
cargo tauri android build --debug --apk --target aarch64    # APK de teste (grande, ~280 MB)
cargo tauri android build --apk --target aarch64             # APK de release, sem assinatura
cargo tauri android dev                                      # no aparelho ou emulador ligado
cargo check --target aarch64-linux-android                   # só confere que o Rust compila
```

O APK sai em `crates/app/gen/android/app/build/outputs/apk/universal/<perfil>/`. O de release vem **sem assinatura**: assine com `apksigner` (e alinhe com `zipalign`) antes de instalar. O `versionCode` vem de `gen/android/app/tauri.properties` (ignorado pelo git); sem ele o APK sai com versionCode 1 e não atualiza por cima de outro. O Actions o escreve a partir da versão do workspace (`major*1000000 + minor*1000 + patch`). A chave de assinatura do Android **não** é a das atualizações do Tauri (`~/.tauri/fullpen.key`); fica fora do repositório e perdê-la obriga a desinstalar o app para instalar uma versão assinada por outra.

## Chave definitiva e Actions

- A chave é `fullpen-android.jks` (alias `fullpen`), guardada fora do repositório em `~/.tauri` ao lado das outras; o SHA-1 do certificado é `60:B6:A1:4D:44:1F:8E:66:BA:F9:3E:92:F5:CE:F1:15:49:CA:C6:30` e está registrado no ID de cliente Android do Google Cloud. **Nunca gere outra**: o ID do Google e a atualização por cima de quem já instalou dependem dela.
- O APK sai **no mesmo `versao.yml`** do instalador de Windows: mesmo número de versão, mesmo release no `fullpen-releases`. O job `android` compila, alinha, assina e confere o SHA-1 do certificado, o pacote e o `versionCode`; o job `publicar` só roda se Windows e Android passaram (a versão nunca sai pela metade) e `release.mjs --exige-android` anexa `Fullpen_<versão>_android-arm64.apk` (de `target/android/`). O APK **não entra no `latest.json`**: o atualizador de Windows só lê a plataforma dele. Secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `FULLPEN_RELEASES_TOKEN`, `FULLPEN_GOOGLE_CLIENT_ID_ANDROID`.
- Instalar: `adb install -r Fullpen_<versão>_android-arm64.apk` (a Proteção Avançada do Google bloqueia abrir o APK no próprio aparelho).

## O que vai no repositório

`crates/app/gen/android/` (projeto Gradle gerado por `cargo tauri android init`, sem as saídas de build) e `crates/app/icons/android/` (ícones; refeitos por `cargo tauri icon <png 1024>` e copiados para `gen/android/app/src/main/res/`). Não edite os arquivos `.kt`/`.gradle` gerados sem necessidade: um `init --force` os refaz.

## Regras de código

- API de janela que não existe no celular (`always_on_top`, `decorations`, `unminimize`, `set_parent` do diálogo, plugins `single-instance` e `updater`) fica em `#[cfg(desktop)]`; o outro lado é `#[cfg(mobile)]` com o equivalente simples (`prewarm` e atualização respondem "nada a fazer").
- A pasta de dados no celular vem de `app.path().app_data_dir()` (o `dirs` não conhece o Android), por isso o `Store` e o `AppState` são criados no `setup`.
- A interface decide pelo `userAgent` (`ehMovel`), nunca pela largura: janela estreita no computador continua sendo o computador.
- O app não recebe "fechar" no celular: tudo é gravado quando a tela sai de vista (`visibilitychange`/`pagehide`, em `tela.ts`).
- Menu: um botão só, "Menu" (`ui/src/menus-movel.ts`), com os mesmos comandos do computador menos os que não se aplicam (`FORA_NO_CELULAR`).

## O que ainda não funciona no celular

- **Abrir `.fullpen`** ("Abrir com" no gerenciador de arquivos, ou compartilhado de outro app): filtros `VIEW` no `AndroidManifest.xml` (tipo `application/x-fullpen` e `*/*` com `pathPattern` pela extensão). A `MainActivity` copia o `content://` para `cache/abrir/<nome>.fullpen.part`, renomeia ao terminar e dispara `fp-abrir` na página; `take_open_paths` move o arquivo para `cache/abrir-lidos/` (apagado depois de 1 dia) e a interface importa como no computador. Teto de 512 MB na cópia. Numa abertura a frio o próprio `watchOpenPaths` já recolhe.
- **Importar e exportar** (PDF, imagem, `.sdocx`): o seletor do Android devolve `content://`, não caminho; precisa de leitura por URI. Os botões e itens ficam escondidos.
- **PDF anotado**: o desenho do PDF usa a API do Windows; no Android precisaria do `PdfRenderer`.
- **Pesquisar a escrita e converter em texto**: usa o reconhecimento do Windows; no celular a busca só vale para o título.
- **Sincronização com o Drive**: ver `docs/architecture/sincronizacao.md`. Mesmo motor e mesmo formato do computador; muda só o login e o cofre (seção abaixo). **Nunca foi executada num aparelho** (a nuvem não tem emulador nem navegador do Android): o que foi conferido é a compilação, os testes do login por endereço do app e o `intent-filter` no manifesto do APK.
- Botão voltar do Android, teclado na tela sobre a caixa de texto e rotação da tela ainda sem tratamento próprio.

## Testar sem o aparelho

Não há emulador na nuvem (sem KVM). Para ver a interface em tamanho de celular, compile o app de computador com `TAURI_CONFIG` trocando o `userAgent` da janela por um de Android e a janela por 412×880: `body.movel` liga e o resultado é o da interface do celular, com o WebKit do Linux no lugar do WebView do Android.

## Barra de ferramentas personalizável (folha)

- A barra da folha tem uma alça (seis pontos): arrastar e soltar a menos de 56 px de uma borda encaixa nela (embaixo, em cima, esquerda, direita); soltar longe das bordas deixa a barra flutuante. A conta é pura e testada em `ui/src/cadernos/barra-layout.ts`.
- Menu "···" > "Personalizar a barra…" (comando `barra.personalizar`): posição e itens visíveis. Tudo vai por `readSetting`/`writeSetting`, chave `barra`; "Restaurar o padrão" volta ao original.
- No celular, os submenus do `popup.ts` abrem em profundidade (o conteúdo é trocado, com "‹" para voltar) e o menu se posiciona abaixo ou acima do botão, conforme couber.

## Sincronização com o Drive no celular

- **Login**: cliente OAuth do tipo **Android** (pacote `com.branaos.fullpen` + SHA-1 da chave definitiva), PKCE, sem segredo. O Google não aceita `127.0.0.1` nesse tipo de cliente: o retorno é `com.branaos.fullpen:/oauth2redirect`. O navegador abre pelo `open_url`; a volta chega pelo plugin `deep-link` (esquema declarado em `plugins.deep-link.mobile` do `tauri.conf.json`, que vira o `intent-filter` do manifesto) e `drive::oauth::entregar` a passa ao login que espera (`iniciar_esquema`). A `MainActivity` é `singleTask`, então a volta reaproveita a tela aberta.
- **Token**: `drive/cofre.rs` (`CofreArquivo`), um arquivo `drive.token` na pasta privada do app (o Android isola essa pasta de outros apps). No computador continua no Gerenciador de Credenciais. `Sincronia::novo(pasta)` nasce no `setup`, porque a pasta só existe depois que o app nasce.
- **ID de cliente**: `FULLPEN_GOOGLE_CLIENT_ID` na compilação do APK (secret `FULLPEN_GOOGLE_CLIENT_ID_ANDROID` no Actions); sem ele o botão não aparece. O celular usa a pasta **FullPen** do Drive (o build DEV de Windows usa "FullPen (dev)").
- **Risco ainda não testado**: o `drive.file` vale por projeto do Google Cloud; computador e celular usam IDs diferentes do **mesmo projeto**, então devem enxergar os mesmos arquivos. Se o celular não vir os cadernos do computador, é aqui que se procura.
