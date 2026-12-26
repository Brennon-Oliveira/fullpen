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

O APK sai em `crates/app/gen/android/app/build/outputs/apk/universal/<perfil>/`. O de release vem **sem assinatura**: assine com `apksigner` (e alinhe com `zipalign`) antes de instalar. A chave de assinatura do Android **não** é a das atualizações do Tauri (`~/.tauri/fullpen.key`); fica fora do repositório e perdê-la obriga a desinstalar o app para instalar uma versão assinada por outra.

## O que vai no repositório

`crates/app/gen/android/` (projeto Gradle gerado por `cargo tauri android init`, sem as saídas de build) e `crates/app/icons/android/` (ícones; refeitos por `cargo tauri icon <png 1024>` e copiados para `gen/android/app/src/main/res/`). Não edite os arquivos `.kt`/`.gradle` gerados sem necessidade: um `init --force` os refaz.

## Regras de código

- API de janela que não existe no celular (`always_on_top`, `decorations`, `unminimize`, `set_parent` do diálogo, plugins `single-instance` e `updater`) fica em `#[cfg(desktop)]`; o outro lado é `#[cfg(mobile)]` com o equivalente simples (`prewarm` e atualização respondem "nada a fazer").
- A pasta de dados no celular vem de `app.path().app_data_dir()` (o `dirs` não conhece o Android), por isso o `Store` e o `AppState` são criados no `setup`.
- A interface decide pelo `userAgent` (`ehMovel`), nunca pela largura: janela estreita no computador continua sendo o computador.
- O app não recebe "fechar" no celular: tudo é gravado quando a tela sai de vista (`visibilitychange`/`pagehide`, em `tela.ts`).
- Menu: um botão só, "Menu" (`ui/src/menus-movel.ts`), com os mesmos comandos do computador menos os que não se aplicam (`FORA_NO_CELULAR`).

## O que ainda não funciona no celular

- **Importar e exportar** (PDF, imagem, `.sdocx`): o seletor do Android devolve `content://`, não caminho; precisa de leitura por URI. Os botões e itens ficam escondidos.
- **PDF anotado**: o desenho do PDF usa a API do Windows; no Android precisaria do `PdfRenderer`.
- **Pesquisar a escrita e converter em texto**: usa o reconhecimento do Windows; no celular a busca só vale para o título.
- **Sincronização com o Drive**: ver `docs/architecture/sincronizacao.md`; o celular segue o mesmo formato de pasta e usa o mesmo `core`, só o login muda (ID de cliente Android).
- Botão voltar do Android, teclado na tela sobre a caixa de texto e rotação da tela ainda sem tratamento próprio.

## Testar sem o aparelho

Não há emulador na nuvem (sem KVM). Para ver a interface em tamanho de celular, compile o app de computador com `TAURI_CONFIG` trocando o `userAgent` da janela por um de Android e a janela por 412×880: `body.movel` liga e o resultado é o da interface do celular, com o WebKit do Linux no lugar do WebView do Android.

## Barra de ferramentas personalizável (folha)

- A barra da folha tem uma alça (seis pontos): arrastar e soltar a menos de 56 px de uma borda encaixa nela (embaixo, em cima, esquerda, direita); soltar longe das bordas deixa a barra flutuante. A conta é pura e testada em `ui/src/cadernos/barra-layout.ts`.
- Menu "···" > "Personalizar a barra…" (comando `barra.personalizar`): posição e itens visíveis. Tudo vai por `readSetting`/`writeSetting`, chave `barra`; "Restaurar o padrão" volta ao original.
- No celular, os submenus do `popup.ts` abrem em profundidade (o conteúdo é trocado, com "‹" para voltar) e o menu se posiciona abaixo ou acima do botão, conforme couber.
