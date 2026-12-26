// (a lógica vem do original: procurar, baixar, instalar e as notas de versão; a divisão em
// módulos, o estado próprio, o IpcError e as notas por idioma são novos)
//
// Atualização automática. O plugin `tauri-plugin-updater` só é chamado daqui, do Rust: a
// interface fala com os comandos abaixo, então o plugin NÃO precisa de permissão em
// `capabilities` (permissão de plugin é para quem o chama pelo JavaScript).
//
// Fluxo, em três passos para a interface poder gravar tudo entre o segundo e o terceiro:
//   1. `check_update`    procura versão nova e guarda o `Update` no estado
//   2. `download_update` baixa e confere a assinatura; guarda os bytes; emite `update-progress`
//   3. `install_update`  roda o instalador (no Windows o app encerra aqui e o instalador o reabre)
//
// Notas de versão: embutidas por `embedded_notes.rs` (modelo do projeto, `include_str!`).
// A lógica de texto (changelog, escolha do idioma) é pura e vive no core (`changelog.rs`).
//
// Estado próprio (`UpdaterState`) em vez de campos no `AppState`: o módulo some sem mexer
// no estado da base. É registrado com `.manage(...)` em `lib.rs` (ver a referência do módulo).

use crate::dev::DEV_BUILD;
use crate::embedded_notes::{EMBEDDED, Embedded, FALLBACK_LANG};
use crate::error::{IpcError, IpcResult};
#[cfg(desktop)]
use crate::lock::lock;
use app_core::changelog;
use serde::Serialize;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(desktop)]
use tauri::Emitter;
use tauri::{AppHandle, State};
#[cfg(desktop)]
use tauri_plugin_updater::{Update, UpdaterExt};

// No celular não há atualizador embutido (o APK novo vem de fora): o tipo some e os comandos
// respondem "nada a atualizar".
#[cfg(mobile)]
#[derive(Clone)]
pub struct Update;

/// Evento emitido durante o download: `{ downloaded, total }` (bytes; `total` pode faltar).
pub const PROGRESS_EVENT: &str = "update-progress";

#[derive(Default)]
#[cfg_attr(mobile, allow(dead_code))]
pub struct UpdaterState {
    update: Mutex<Option<Update>>,
    bytes: Mutex<Option<Vec<u8>>>,
    /// Versão da execução anterior, lida ANTES de `note_running_version` trocá-la.
    previous_version: Option<String>,
    /// Verdadeiro até a primeira leitura de `startup_release_notes` (a nota aparece uma vez).
    just_updated: AtomicBool,
}

impl UpdaterState {
    /// `previous_version` e `just_updated` vêm do `Store` (ver `lib.rs`).
    pub fn new(previous_version: Option<String>, just_updated: bool) -> Self {
        Self {
            previous_version,
            just_updated: AtomicBool::new(just_updated),
            ..Self::default()
        }
    }

    /// Consome o aviso de "acabou de atualizar": só a primeira chamada devolve `true`.
    fn take_just_updated(&self) -> bool {
        self.just_updated.swap(false, Ordering::SeqCst)
    }
}

#[derive(Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    /// O texto de `latest.json` (puro, sem os `#` dos títulos), se houver.
    pub notes: Option<String>,
}

#[derive(Serialize)]
pub struct Notes {
    pub version: String,
    pub markdown: String,
}

#[cfg(desktop)]
#[derive(Serialize, Clone)]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

/// Procura uma versão nova (`plugins.updater` no `tauri.conf.json`) e a guarda no estado.
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> IpcResult<Option<UpdateInfo>> {
    // o build de desenvolvimento nunca se atualiza: trocaria o app pelo instalador de produção
    if DEV_BUILD {
        return Ok(None);
    }
    procurar(app, state).await
}

#[cfg(mobile)]
async fn procurar(
    _app: AppHandle,
    _state: State<'_, UpdaterState>,
) -> IpcResult<Option<UpdateInfo>> {
    Ok(None)
}

#[cfg(desktop)]
async fn procurar(app: AppHandle, state: State<'_, UpdaterState>) -> IpcResult<Option<UpdateInfo>> {
    let update = app
        .updater()
        .map_err(IpcError::internal)?
        .check()
        .await
        .map_err(IpcError::internal)?;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
    });
    *lock(&state.update)? = update;
    *lock(&state.bytes)? = None;
    Ok(info)
}

/// Baixa e confere a assinatura do instalador. Não instala nada: a interface ainda vai gravar
/// o que for preciso antes de chamar `install_update`.
#[tauri::command]
pub async fn download_update(app: AppHandle, state: State<'_, UpdaterState>) -> IpcResult<()> {
    baixar(app, state).await
}

#[cfg(mobile)]
async fn baixar(_app: AppHandle, _state: State<'_, UpdaterState>) -> IpcResult<()> {
    Err(IpcError::not_found("pending_update"))
}

#[cfg(desktop)]
async fn baixar(app: AppHandle, state: State<'_, UpdaterState>) -> IpcResult<()> {
    let update = pending(&state)?;
    let mut downloaded: u64 = 0;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                // falha ao emitir não pode abortar o download
                let _ = app.emit(PROGRESS_EVENT, Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(IpcError::internal)?;
    *lock(&state.bytes)? = Some(bytes);
    Ok(())
}

/// Roda o instalador baixado. No Windows o app encerra aqui e o instalador o reabre; nos outros
/// sistemas o pacote é trocado com o app aberto, então ele é reiniciado já na versão nova.
/// Só chamar depois de gravar tudo o que o app guarda.
#[tauri::command]
pub fn install_update(app: AppHandle, state: State<'_, UpdaterState>) -> IpcResult<()> {
    instalar(app, state)
}

#[cfg(mobile)]
fn instalar(_app: AppHandle, _state: State<'_, UpdaterState>) -> IpcResult<()> {
    Err(IpcError::not_found("pending_update"))
}

#[cfg(desktop)]
fn instalar(app: AppHandle, state: State<'_, UpdaterState>) -> IpcResult<()> {
    let update = pending(&state)?;
    let bytes = lock(&state.bytes)?
        .take()
        .ok_or_else(|| IpcError::not_found("downloaded_update"))?;
    update.install(bytes).map_err(IpcError::internal)?;
    #[cfg(not(windows))]
    app.restart();
    #[cfg(windows)]
    {
        let _ = app;
        Ok(())
    }
}

/// A nota da versão em execução, no idioma pedido (`lang` opcional; ver `embedded`).
#[tauri::command]
pub fn release_notes(app: AppHandle, lang: Option<String>) -> IpcResult<Notes> {
    let e = embedded(lang.as_deref())?;
    Ok(Notes {
        version: app.package_info().version.to_string(),
        markdown: e.release_notes.trim().to_string(),
    })
}

/// Na primeira abertura depois de uma atualização, a nota de versão (uma vez só). Quem pulou
/// versões vê tudo o que entrou desde a que tinha; com uma só versão nova, é a nota de sempre.
/// Fora desse caso devolve `None`.
#[tauri::command]
pub fn startup_release_notes(
    app: AppHandle,
    state: State<'_, UpdaterState>,
    lang: Option<String>,
) -> IpcResult<Option<Notes>> {
    if !state.take_just_updated() {
        return Ok(None);
    }
    let version = app.package_info().version.to_string();
    let e = embedded(lang.as_deref())?;
    let markdown = changelog::startup_notes(
        e.changelog,
        e.release_notes,
        state.previous_version.as_deref(),
        &version,
    );
    Ok(Some(Notes { version, markdown }))
}

/// O histórico completo de versões, da mais nova para a mais antiga, no idioma pedido.
#[tauri::command]
pub fn open_changelog(lang: Option<String>) -> IpcResult<Notes> {
    let e = embedded(lang.as_deref())?;
    let entries = changelog::parse(e.changelog);
    let all = changelog::range(&entries, None, None);
    let version = all
        .first()
        .map(|e| e.version.clone())
        .ok_or_else(|| IpcError::not_found("changelog"))?;
    Ok(Notes {
        version,
        markdown: changelog::render(&all),
    })
}

/// O `Update` guardado por `check_update`. Solta a trava antes de qualquer `await`.
#[cfg(desktop)]
fn pending(state: &UpdaterState) -> IpcResult<Update> {
    lock(&state.update)?
        .clone()
        .ok_or_else(|| IpcError::not_found("pending_update"))
}

/// Notas embutidas no idioma pedido; reserva: `FALLBACK_LANG`.
fn embedded(lang: Option<&str>) -> IpcResult<&'static Embedded> {
    let items: Vec<(&str, &'static Embedded)> = EMBEDDED.iter().map(|e| (e.lang, e)).collect();
    changelog::pick_locale(&items, lang, FALLBACK_LANG)
        .copied()
        .ok_or_else(|| IpcError::not_found("release_notes"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn just_updated_is_consumed_once() {
        let s = UpdaterState::new(Some("1.0.0".into()), true);
        assert!(s.take_just_updated());
        assert!(!s.take_just_updated());
    }

    #[test]
    fn fresh_install_does_not_show_notes() {
        let s = UpdaterState::new(None, false);
        assert!(!s.take_just_updated());
    }

    #[test]
    fn embedded_falls_back_to_the_base_language() {
        let e = embedded(Some("zz-ZZ")).unwrap();
        assert_eq!(e.lang, FALLBACK_LANG);
        assert!(embedded(None).is_ok());
    }

    #[test]
    fn pending_without_check_is_not_found() {
        let s = UpdaterState::default();
        // `Update` não implementa `Debug`: nada de `unwrap_err`
        assert_eq!(
            pending(&s).err(),
            Some(IpcError::not_found("pending_update"))
        );
    }
}
