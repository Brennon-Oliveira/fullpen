// Janelas de itens arrastáveis: estado volátil, criação de janela, posição, colocação de um item
// em outra janela. Os comandos IPC ficam em `commands/janelas.rs`; a sessão (`Workspace`) vive em
// `AppState::session` e é gravada por `AppState::persist_session`.
//
// Janelas do módulo:
// - `main`: a principal (declarada no `tauri.conf.json`);
// - `win-N`: janelas flutuantes com itens;
// - `spare-*`: janela reserva, escondida e já carregada, que vira `win-N` quando um item sai;
// - `ghost`: sombra transparente que acompanha o ponteiro durante o arrasto.

use crate::error::{IpcError, IpcResult};
use crate::lock::lock;
use crate::state::AppState;
use app_core::{Geometry, Item, MAIN_WINDOW};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use uuid::Uuid;

/// Janela minúscula e transparente que acompanha o ponteiro enquanto um item é arrastado.
pub const GHOST: &str = "ghost";

/// Quanto esperar a interface de uma janela se mostrar antes de mostrá-la à força.
const SHOW_FALLBACK: Duration = Duration::from_secs(6);

/// Nomes dos eventos entre Rust e interface (a interface os ouve com `listenHere`).
pub mod events {
    pub const ITEM_INCOMING: &str = "tab-incoming";
    pub const DRAG_OVER: &str = "drag-over";
    pub const DRAG_LEAVE: &str = "drag-leave";
    pub const GHOST_TITLE: &str = "ghost-title";
}

#[derive(Clone, Serialize)]
struct DragOver {
    /// Janela a que o aviso se destina (a interface confere: ela decide se mostra o espaço).
    target: String,
    cx: f64,
    cy: f64,
    title: String,
}

/// Estado volátil das janelas (nada disto vai para o disco). Registre com
/// `.manage(JanelasState::default())`.
#[derive(Default)]
pub struct JanelasState {
    /// Janela escondida já carregada, à espera de um item (tirar um item fica instantâneo).
    pub spare: Mutex<Option<String>>,
    /// Janela cuja barra está sob o ponteiro durante um arrasto (para avisá-la ao sair).
    pub drag_over: Mutex<Option<String>>,
    /// A janela sob o ponteiro aceita o item onde ele está (barra ou borda de painel). No meio de
    /// um painel ela não aceita: o item vira uma janela própria.
    pub drag_accept: Mutex<bool>,
    /// Arrasto do único item de uma janela: é a própria janela que anda. Guarda a distância do
    /// canto dela ao ponteiro (px físicos).
    pub self_drag: Mutex<Option<(i32, i32)>>,
    /// Itens removidos nesta execução: uma gravação atrasada de uma janela não pode ressuscitá-los.
    pub closed: Mutex<HashSet<Uuid>>,
}

/// Falha de janela/webview (criar, mover, emitir): erro inesperado de biblioteca.
pub fn win_err(e: impl std::fmt::Display) -> IpcError {
    IpcError::internal(e)
}

/// Janela que recebe itens (a sombra não recebe).
pub fn is_tab_window(label: &str) -> bool {
    label != GHOST
}

pub fn geometry_of(w: &WebviewWindow) -> Option<Geometry> {
    let p = w.outer_position().ok()?;
    let s = w.outer_size().ok()?;
    Some(Geometry {
        x: p.x,
        y: p.y,
        w: s.width,
        h: s.height,
    })
}

/// Título das janelas criadas por Rust: o nome do produto no `tauri.conf.json`. A interface o
/// troca depois (`setTitle`) quando souber o título do item.
fn app_title(app: &AppHandle) -> String {
    app.config().product_name.clone().unwrap_or_default()
}

/// Cria uma janela de itens escondida (a interface se mostra ao terminar de carregar, com
/// `window_ready`, sem flash branco).
pub fn build_window(
    app: &AppHandle,
    label: &str,
    geometry: Option<Geometry>,
    at: Option<(i32, i32)>,
) -> IpcResult<()> {
    // "no topo" e "sem moldura" vêm da sessão: valem também ao reabrir o app
    let (on_top, frameless) = app
        .state::<AppState>()
        .with_session(|s| {
            (
                s.workspace.on_top_of(label),
                s.workspace.frameless_of(label),
            )
        })
        .unwrap_or_default();
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(app_title(app))
        .inner_size(900.0, 620.0)
        .visible(false);
    #[cfg(desktop)]
    let builder = builder.always_on_top(on_top).decorations(!frameless);
    #[cfg(mobile)]
    let _ = (on_top, frameless);
    let win = builder.build().map_err(win_err)?;
    if let Some(g) = geometry {
        let _ = win.set_size(PhysicalSize::new(g.w, g.h));
        let _ = win.set_position(PhysicalPosition::new(g.x, g.y));
    } else if let Some((x, y)) = at {
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    Ok(())
}

/// Rede de segurança: toda janela nasce escondida e se mostra com `window_ready`. Se a interface
/// dela falhar ao iniciar, a janela (e o item nela) ficaria invisível; depois de um tempo ela é
/// mostrada de qualquer jeito. Não use na janela reserva, que fica escondida de propósito.
pub fn show_later(app: &AppHandle, label: &str) {
    let (app, label) = (app.clone(), label.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(SHOW_FALLBACK);
        if let Some(w) = app.get_webview_window(&label)
            && !w.is_visible().unwrap_or(true)
        {
            let _ = w.show();
        }
    });
}

/// Reabre as janelas flutuantes da sessão anterior, no mesmo lugar. Chame no `setup` do Tauri.
pub fn restore_windows(app: &AppHandle) -> IpcResult<()> {
    let state = app.state::<AppState>();
    let labels = state.with_session(|s| {
        s.workspace
            .floating_labels()
            .into_iter()
            .map(|l| {
                let g = s.workspace.geometry_of(&l);
                (l, g)
            })
            .collect::<Vec<_>>()
    })?;
    for (label, geometry) in labels {
        build_window(app, &label, geometry, None)?;
        show_later(app, &label);
    }
    // a principal não é criada aqui: o "no topo" dela é reaplicado
    if state.with_session(|s| s.workspace.on_top_of(MAIN_WINDOW))?
        && let Some(main) = app.get_webview_window(MAIN_WINDOW)
    {
        #[cfg(desktop)]
        let _ = main.set_always_on_top(true);
        #[cfg(mobile)]
        let _ = main;
    }
    Ok(())
}

/// Janela de itens (que não seja `skip`) sob o ponto (pixels físicos da tela). Havendo janelas
/// sobrepostas, vale a que tem o foco e, depois, as flutuantes (costumam estar sobre a principal).
pub fn window_at(app: &AppHandle, x: i32, y: i32, skip: &str) -> Option<WebviewWindow> {
    let mut hits: Vec<WebviewWindow> = app
        .webview_windows()
        .into_iter()
        .filter_map(|(label, w)| {
            if label == skip
                || !is_tab_window(&label)
                || !w.is_visible().unwrap_or(false)
                || w.is_minimized().unwrap_or(false)
            {
                return None;
            }
            let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
            (x >= p.x && x < p.x + s.width as i32 && y >= p.y && y < p.y + s.height as i32)
                .then_some(w)
        })
        .collect();
    hits.sort_by_key(|w| (!w.is_focused().unwrap_or(false), w.label() == MAIN_WINDOW));
    hits.into_iter().next()
}

/// Distância do canto externo da janela ao ponto do item onde o usuário o segurou (px físicos).
pub fn grab_offset(window: &WebviewWindow, gx: f64, gy: f64) -> (i32, i32) {
    let scale = window.scale_factor().unwrap_or(1.0);
    match (window.outer_position(), window.inner_position()) {
        (Ok(o), Ok(i)) => (
            i.x - o.x + (gx * scale) as i32,
            i.y - o.y + (gy * scale) as i32,
        ),
        _ => ((gx * scale) as i32, (40.0 * scale + gy * scale) as i32),
    }
}

/// Leva o item (com o estado mais recente que a janela de origem conhece) para outra janela.
/// `to`: o rótulo de uma janela aberta, ou `"new"` para uma janela nova, na posição `at` (pixels
/// físicos da tela) se houver. Devolve o rótulo de destino.
///
/// Se a janela de destino não abrir (ou não receber o item), o item volta para onde estava e o
/// erro sobe: a interface de origem só o tira da barra quando o comando termina bem. Conteúdo que
/// `new_item` tenha gravado em disco para um item novo é limpeza do projeto.
///
/// Síncrona de propósito (sem `await`): os comandos que a chamam são `async` só para rodar fora da
/// thread principal, onde criar janela no Windows pode travar.
pub fn place_item(
    app: &AppHandle,
    state: &AppState,
    janelas: &JanelasState,
    from: &str,
    tab: Item,
    to: &str,
    at: Option<(i32, i32)>,
) -> IpcResult<String> {
    // "nova janela": usa a reserva já carregada, se houver (aparece na hora)
    let spare = if to == "new" {
        // uma reserva que já não existe levaria o item para lugar nenhum
        lock(&janelas.spare)?
            .take()
            .filter(|l| app.get_webview_window(l).is_some())
    } else {
        None
    };
    let fresh = spare.is_none() && (to == "new" || app.get_webview_window(to).is_none());
    let (label, previous) = state.with_session(|s| {
        let previous = s
            .workspace
            .items
            .iter()
            .find(|t| t.id == tab.id)
            .map(|t| t.window.clone());
        let label = match &spare {
            Some(sp) => sp.clone(),
            None if fresh => s.workspace.fresh_label(),
            None => to.to_string(),
        };
        if label != from {
            s.workspace.move_item(tab.clone(), &label);
            s.workspace.prune_windows();
        }
        (label, previous)
    })?;
    if label == from {
        return Ok(label);
    }
    state.persist_session()?;

    let origin = app.get_webview_window(from).and_then(|w| geometry_of(&w));
    // a janela nova nasce deslocada da de origem (ou onde o usuário soltou o item)
    let pos = at.or_else(|| origin.map(|g| (g.x + 48, g.y + 48)));
    let delivered = if fresh {
        build_window(app, &label, None, pos)
    } else {
        let mut moved = tab.clone();
        moved.window = label.clone();
        app.emit_to(label.as_str(), events::ITEM_INCOMING, moved)
            .map_err(win_err)
    };
    if let Err(err) = delivered {
        state.with_session(|s| s.workspace.undo_move(tab, previous.as_deref()))?;
        state.persist_session()?;
        return Err(err);
    }
    if !fresh && let Some(w) = app.get_webview_window(&label) {
        if spare.is_some() {
            // a reserva ainda está escondida: posiciona; a própria janela se mostra ao receber o item
            if let Some(g) = origin {
                let _ = w.set_size(PhysicalSize::new(g.w, g.h));
            }
            if let Some((x, y)) = pos {
                let _ = w.set_position(PhysicalPosition::new(x, y));
            }
        } else {
            #[cfg(desktop)]
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }
    if fresh || spare.is_some() {
        show_later(app, &label);
    }
    Ok(label)
}

/// Termina o arrasto: esconde a sombra e avisa a janela que estava sob o ponteiro.
pub fn end_drag(app: &AppHandle, janelas: &JanelasState) -> IpcResult<()> {
    *lock(&janelas.drag_accept)? = false;
    *lock(&janelas.self_drag)? = None;
    if let Some(g) = app.get_webview_window(GHOST) {
        let _ = g.hide();
    }
    if let Some(old) = lock(&janelas.drag_over)?.take() {
        let _ = app.emit_to(old.as_str(), events::DRAG_LEAVE, old.clone());
    }
    Ok(())
}

/// Avisa a janela `t` de onde o ponteiro está (coordenadas dela, px lógicos).
pub fn emit_drag_over(app: &AppHandle, t: &WebviewWindow, x: i32, y: i32, title: String) {
    let scale = t.scale_factor().unwrap_or(1.0);
    if let Ok(i) = t.inner_position() {
        let payload = DragOver {
            target: t.label().to_string(),
            cx: f64::from(x - i.x) / scale,
            cy: f64::from(y - i.y) / scale,
            title,
        };
        let _ = app.emit_to(t.label(), events::DRAG_OVER, payload);
    }
}
