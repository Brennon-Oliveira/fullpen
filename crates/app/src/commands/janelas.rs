// Comandos IPC das janelas de itens arrastáveis. Os nomes dos comandos e dos parâmetros (`tab`,
// `to`, `selfDrag`...) são o contrato com `ui/src/api.ts` e com os arquivos de `ui/src` do
// módulo. Os comandos de janela são `async` para rodar fora da thread principal.

use crate::error::IpcResult;
// no celular só o `prewarm` (que nada faz) existe: estes itens são do computador
#[cfg_attr(mobile, allow(unused_imports))]
use crate::janelas::{
    GHOST, JanelasState, build_window, emit_drag_over, end_drag, events, geometry_of, grab_offset,
    is_tab_window, place_item, win_err, window_at,
};
use crate::janelas_item;
use crate::lock::lock;
use crate::state::AppState;
use crate::util::parse_id;
use app_core::{Item, MAIN_WINDOW, Workspace};
use serde::Serialize;
#[cfg_attr(mobile, allow(unused_imports))]
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
#[cfg_attr(mobile, allow(unused_imports))]
use uuid::Uuid;

/// O que uma janela recebe ao abrir: só os itens dela, com o ativo, e a grade de painéis.
#[derive(Serialize)]
pub struct WindowView {
    pub workspace: Workspace,
    /// Grade de painéis desta janela (a interface a interpreta).
    pub layout: Option<serde_json::Value>,
}

/// Janela aberta, para o menu "mover para...". O Rust não devolve texto: a interface monta o
/// nome com `number` (1 = principal) e `title` (título do item ativo).
#[derive(Serialize)]
pub struct WindowInfo {
    pub label: String,
    pub number: usize,
    pub title: String,
}

/// Carrega a parte da sessão que é da janela que perguntou. Se `janelas_item::MAIN_ALWAYS_HAS_ITEM`,
/// a principal nunca fica sem item.
#[tauri::command]
pub fn load_window(state: State<AppState>, window: WebviewWindow) -> IpcResult<WindowView> {
    let label = window.label().to_string();
    if label == MAIN_WINDOW && janelas_item::MAIN_ALWAYS_HAS_ITEM {
        let empty = state.with_session(|s| s.workspace.window_items(MAIN_WINDOW).is_empty())?;
        if empty {
            let item = janelas_item::new_item(&state)?;
            state.with_session(|s| {
                s.workspace.set_active(MAIN_WINDOW, Some(item.id));
                s.workspace.items.push(item);
            })?;
            state.persist_session()?;
        }
    }
    state.with_session(|s| WindowView {
        workspace: s.workspace.view_for(&label),
        layout: s.workspace.layout_of(&label),
    })
}

/// A janela envia seus itens (na ordem dela) e o ativo. Só atualiza: fechar e mover são comandos próprios.
#[tauri::command]
pub fn save_window(
    state: State<AppState>,
    janelas: State<JanelasState>,
    window: WebviewWindow,
    tabs: Vec<Item>,
    active: Option<String>,
    layout: Option<serde_json::Value>,
) -> IpcResult<()> {
    let label = window.label().to_string();
    let active = active.as_deref().map(parse_id).transpose()?;
    let closed = lock(&janelas.closed)?.clone();
    let geometry = if window.is_maximized().unwrap_or(false) {
        None
    } else {
        geometry_of(&window)
    };
    state.with_session(|s| {
        s.workspace
            .apply_window(&label, tabs, active, &closed, janelas_item::reconcile);
        s.workspace.set_layout(&label, layout);
        if let Some(g) = geometry {
            s.workspace.set_geometry(&label, g);
        }
    })?;
    state.persist_session()
}

/// Remove o item da sessão (fechar de verdade). Lembra o id para que uma gravação atrasada de
/// outra janela não o traga de volta. O projeto limpa o que for dele (conteúdo, caches) em volta.
#[tauri::command]
pub fn close_item(
    state: State<AppState>,
    janelas: State<JanelasState>,
    id: String,
) -> IpcResult<()> {
    let id = parse_id(&id)?;
    lock(&janelas.closed)?.insert(id);
    state.with_session(|s| {
        s.workspace.remove_item(id);
        s.workspace.prune_windows();
    })?;
    state.persist_session()
}

/// Janelas de itens abertas (sem a reserva).
#[tauri::command]
pub fn list_windows(
    app: AppHandle,
    state: State<AppState>,
    janelas: State<JanelasState>,
) -> IpcResult<Vec<WindowInfo>> {
    let spare = lock(&janelas.spare)?.clone();
    let mut labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|l| is_tab_window(l) && spare.as_deref() != Some(l.as_str()))
        .collect();
    labels.sort_by_key(|l| (l != MAIN_WINDOW, l.clone()));
    state.with_session(|s| {
        let floating = s.workspace.floating_labels();
        labels
            .into_iter()
            .map(|label| {
                let number = if label == MAIN_WINDOW {
                    1
                } else {
                    floating
                        .iter()
                        .position(|l| *l == label)
                        .map_or(2, |i| i + 2)
                };
                let title = s
                    .workspace
                    .active_of(&label)
                    .and_then(|id| s.workspace.items.iter().find(|t| t.id == id))
                    .map(|t| t.title.clone())
                    .unwrap_or_default();
                WindowInfo {
                    label,
                    number,
                    title,
                }
            })
            .collect()
    })
}

#[tauri::command]
pub async fn move_tab(
    app: AppHandle,
    state: State<'_, AppState>,
    janelas: State<'_, JanelasState>,
    window: WebviewWindow,
    tab: Item,
    to: String,
) -> IpcResult<String> {
    place_item(&app, &state, &janelas, window.label(), tab, &to, None)
}

/// Item novo (de `janelas_item::new_item`) numa janela nova.
#[tauri::command]
pub async fn new_window(
    app: AppHandle,
    state: State<'_, AppState>,
    janelas: State<'_, JanelasState>,
    window: WebviewWindow,
) -> IpcResult<String> {
    let item = janelas_item::new_item(&state)?;
    place_item(&app, &state, &janelas, window.label(), item, "new", None)
}

/// Cria, em segundo plano, a janela reserva (se ainda não houver) e a sombra do arrasto: quando um
/// item é solto fora da barra, a janela já está carregada e aparece na hora.
#[tauri::command]
pub async fn prewarm(app: AppHandle, janelas: State<'_, JanelasState>) -> IpcResult<()> {
    // o celular tem uma janela só: não há reserva nem sombra de arrasto
    #[cfg(mobile)]
    {
        let _ = (app, janelas);
        Ok(())
    }
    #[cfg(desktop)]
    prewarm_desktop(app, janelas)
}

#[cfg(desktop)]
fn prewarm_desktop(app: AppHandle, janelas: State<'_, JanelasState>) -> IpcResult<()> {
    if app.get_webview_window(GHOST).is_none() {
        let title = app.config().product_name.clone().unwrap_or_default();
        let ghost = WebviewWindowBuilder::new(&app, GHOST, WebviewUrl::App("index.html".into()))
            .title(title)
            .inner_size(220.0, 40.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .build()
            .map_err(win_err)?;
        // O mouse atravessa a sombra. No Linux a janela GTK só existe depois de mostrada (antes
        // disso o tao entra em pânico), então lá isso é feito em `drag_start`, após o `show`.
        #[cfg(not(target_os = "linux"))]
        let _ = ghost.set_ignore_cursor_events(true);
        #[cfg(target_os = "linux")]
        let _ = ghost;
    }
    let label = {
        let mut spare = lock(&janelas.spare)?;
        if spare.is_some() {
            return Ok(());
        }
        let label = format!("spare-{}", &Uuid::new_v4().simple().to_string()[..8]);
        *spare = Some(label.clone());
        label
    };
    build_window(&app, &label, None, None)
}

/// Começou a arrastar um item para fora da barra. Normalmente mostra a sombra (com o título) no
/// ponteiro; se o item é o único da janela (`self_drag`), a própria janela anda com o mouse.
// Cada parâmetro é uma chave do `invoke` da interface: o contrato impede agrupá-los.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn drag_start(
    app: AppHandle,
    janelas: State<JanelasState>,
    window: WebviewWindow,
    title: String,
    x: i32,
    y: i32,
    gx: f64,
    gy: f64,
    self_drag: bool,
) -> IpcResult<()> {
    if self_drag {
        *lock(&janelas.self_drag)? = Some(grab_offset(&window, gx, gy));
        return Ok(());
    }
    if let Some(g) = app.get_webview_window(GHOST) {
        let _ = app.emit_to(GHOST, events::GHOST_TITLE, title);
        let _ = g.set_position(PhysicalPosition::new(x + 14, y + 14));
        let _ = g.show();
        #[cfg(target_os = "linux")]
        let _ = g.set_ignore_cursor_events(true);
    }
    Ok(())
}

/// O ponteiro andou: a sombra o acompanha e, se ele está sobre a barra de outra janela, essa
/// janela mostra onde o item entraria.
#[tauri::command]
pub fn drag_move(
    app: AppHandle,
    janelas: State<JanelasState>,
    window: WebviewWindow,
    title: String,
    x: i32,
    y: i32,
) -> IpcResult<()> {
    let target = window_at(&app, x, y, window.label());
    let self_drag = *lock(&janelas.self_drag)?;
    match self_drag {
        // a janela anda com o mouse; sobre a barra de outra janela ela fica logo abaixo do ponteiro,
        // para não cobrir o espaço que a barra mostra
        Some((ox, oy)) => {
            let below = (24.0 * window.scale_factor().unwrap_or(1.0)) as i32;
            let _ = window.set_position(PhysicalPosition::new(
                x - ox,
                if target.is_some() { y + below } else { y - oy },
            ));
        }
        None => {
            if let Some(g) = app.get_webview_window(GHOST) {
                let _ = g.set_position(PhysicalPosition::new(x + 14, y + 14));
            }
        }
    }
    let new_over = target.as_ref().map(|w| w.label().to_string());
    {
        let mut over = lock(&janelas.drag_over)?;
        if *over != new_over {
            *lock(&janelas.drag_accept)? = false;
            if let Some(old) = over.as_ref() {
                let _ = app.emit_to(old.as_str(), events::DRAG_LEAVE, old.clone());
            }
            *over = new_over;
        }
    }
    match target {
        Some(t) => emit_drag_over(&app, &t, x, y, title),
        None => *lock(&janelas.drag_accept)? = false,
    }
    Ok(())
}

/// Cancelou (ou soltou de volta na própria janela): só some com a sombra.
#[tauri::command]
pub fn drag_cancel(app: AppHandle, janelas: State<JanelasState>) -> IpcResult<()> {
    end_drag(&app, &janelas)
}

/// Soltou o item em (x, y) da tela. Sobre a barra de outra janela, ele entra lá (no lugar que a
/// barra mostrou); em qualquer outro lugar, vira uma janela nova que aparece ali mesmo. `gx`/`gy`
/// é onde, dentro do item, ele foi segurado (px lógicos): a janela nova nasce com o item sob o ponteiro.
// Cada parâmetro é uma chave do `invoke` da interface: o contrato impede agrupá-los.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn drop_tab(
    app: AppHandle,
    state: State<'_, AppState>,
    janelas: State<'_, JanelasState>,
    window: WebviewWindow,
    tab: Item,
    x: i32,
    y: i32,
    gx: f64,
    gy: f64,
) -> IpcResult<String> {
    let was_self_drag = lock(&janelas.self_drag)?.is_some();
    let accepted = *lock(&janelas.drag_accept)?;
    end_drag(&app, &janelas)?;
    let from = window.label().to_string();
    if accepted && let Some(t) = window_at(&app, x, y, &from) {
        return place_item(&app, &state, &janelas, &from, tab, t.label(), None);
    }
    let (ox, oy) = grab_offset(&window, gx, gy);
    if was_self_drag {
        // soltou a janela solta por aí: ela já está onde o usuário a deixou
        let _ = window.set_position(PhysicalPosition::new(x - ox, y - oy));
        return Ok(from);
    }
    place_item(
        &app,
        &state,
        &janelas,
        &from,
        tab,
        "new",
        Some((x - ox, y - oy)),
    )
}

/// A janela sob o ponteiro avisa se aceita o item no ponto onde ele está.
#[tauri::command]
pub fn drag_accept(janelas: State<JanelasState>, accept: bool) -> IpcResult<()> {
    *lock(&janelas.drag_accept)? = accept;
    Ok(())
}

/// A janela terminou de carregar: mostra.
#[tauri::command]
pub fn window_ready(window: WebviewWindow) {
    let _ = window.show();
}
