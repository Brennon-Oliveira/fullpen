//! Itens arrastáveis em várias janelas. Cada item pertence a uma janela (`Item::window`); o estado
//! de todas as janelas fica num único `Workspace` (dentro da sessão), e cada janela só mexe nos
//! próprios itens. O core não sabe o que é um item (aba, cartão, documento): os campos do projeto
//! passam por `Item::extra`, sem tipo, e nunca são interpretados aqui.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

/// Rótulo da janela principal (o mesmo de `app.windows[0].label` no `tauri.conf.json`).
pub const MAIN_WINDOW: &str = "main";

fn main_window() -> String {
    MAIN_WINDOW.to_string()
}

/// Posição e tamanho de uma janela, em pixels físicos da tela.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

/// O que se arrasta entre janelas. Os campos além de `id`, `window` e `title` são do projeto e
/// ficam em `extra` (no JSON aparecem no mesmo nível, sem aninhar).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: Uuid,
    /// Rótulo da janela dona. Sessões antigas, sem o campo, caem na principal.
    #[serde(default = "main_window")]
    pub window: String,
    #[serde(default)]
    pub title: String,
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl Item {
    /// Item novo, com id novo, na janela principal e sem campos do projeto.
    pub fn fresh() -> Self {
        Self::new(Uuid::new_v4())
    }

    /// Item com o id dado, na janela principal e sem campos do projeto.
    pub fn new(id: Uuid) -> Self {
        Self {
            id,
            window: main_window(),
            title: String::new(),
            extra: serde_json::Map::new(),
        }
    }
}

/// Janela flutuante (os itens dela têm `Item::window` igual ao `label`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowState {
    pub label: String,
    #[serde(default)]
    pub active: Option<Uuid>,
    #[serde(default)]
    pub geometry: Option<Geometry>,
    /// Grade de painéis da janela (árvore de divisões). Opaca para o core: só a UI a entende, e
    /// uma versão que não a conheça simplesmente a ignora.
    #[serde(default)]
    pub layout: Option<serde_json::Value>,
    /// "Manter no topo". Omitido quando falso: sessões antigas valem como desligado.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub on_top: bool,
    /// Sem a moldura do sistema (a interface desenha a barra). Omitido quando falso.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub frameless: bool,
}

/// Todos os itens de todas as janelas, na ordem de gravação. `active` é o item ativo da janela
/// principal; os das flutuantes ficam em `windows`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Workspace {
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub windows: Vec<WindowState>,
}

impl Workspace {
    /// Sem itens, sem ativo e sem janelas registradas (usado por `skip_serializing_if` na sessão).
    pub fn is_empty(&self) -> bool {
        self.items.is_empty() && self.active.is_none() && self.windows.is_empty()
    }

    pub fn window_items(&self, label: &str) -> Vec<Item> {
        self.items
            .iter()
            .filter(|t| t.window == label)
            .cloned()
            .collect()
    }

    /// Item ativo da janela (o salvo, se ainda existir; senão o primeiro).
    pub fn active_of(&self, label: &str) -> Option<Uuid> {
        let saved = if label == MAIN_WINDOW {
            self.active
        } else {
            self.windows
                .iter()
                .find(|w| w.label == label)
                .and_then(|w| w.active)
        };
        let mine = || self.items.iter().filter(|t| t.window == label);
        saved
            .filter(|id| mine().any(|t| t.id == *id))
            .or_else(|| mine().next().map(|t| t.id))
    }

    pub fn set_active(&mut self, label: &str, id: Option<Uuid>) {
        if label == MAIN_WINDOW {
            self.active = id;
        } else {
            self.window_state(label).active = id;
        }
    }

    fn window_state(&mut self, label: &str) -> &mut WindowState {
        let i = match self.windows.iter().position(|w| w.label == label) {
            Some(i) => i,
            None => {
                self.windows.push(WindowState {
                    label: label.to_string(),
                    active: None,
                    geometry: None,
                    layout: None,
                    on_top: false,
                    frameless: false,
                });
                self.windows.len() - 1
            }
        };
        &mut self.windows[i]
    }

    pub fn set_geometry(&mut self, label: &str, g: Geometry) {
        if label != MAIN_WINDOW {
            self.window_state(label).geometry = Some(g);
        }
    }

    pub fn set_on_top(&mut self, label: &str, on_top: bool) {
        if on_top || self.windows.iter().any(|w| w.label == label) {
            self.window_state(label).on_top = on_top;
        }
    }

    pub fn on_top_of(&self, label: &str) -> bool {
        self.windows.iter().any(|w| w.label == label && w.on_top)
    }

    pub fn set_frameless(&mut self, label: &str, frameless: bool) {
        if frameless || self.windows.iter().any(|w| w.label == label) {
            self.window_state(label).frameless = frameless;
        }
    }

    pub fn frameless_of(&self, label: &str) -> bool {
        self.windows.iter().any(|w| w.label == label && w.frameless)
    }

    pub fn set_layout(&mut self, label: &str, layout: Option<serde_json::Value>) {
        if layout.is_some() || self.windows.iter().any(|w| w.label == label) {
            self.window_state(label).layout = layout;
        }
    }

    pub fn layout_of(&self, label: &str) -> Option<serde_json::Value> {
        self.windows
            .iter()
            .find(|w| w.label == label)
            .and_then(|w| w.layout.clone())
    }

    pub fn geometry_of(&self, label: &str) -> Option<Geometry> {
        self.windows
            .iter()
            .find(|w| w.label == label)
            .and_then(|w| w.geometry)
    }

    /// O que uma janela enxerga: só os itens dela, com o ativo dela em `active`.
    pub fn view_for(&self, label: &str) -> Workspace {
        Workspace {
            items: self.window_items(label),
            active: self.active_of(label),
            windows: Vec::new(),
        }
    }

    /// Janelas flutuantes que têm itens, na ordem em que aparecem.
    pub fn floating_labels(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for t in &self.items {
            if t.window != MAIN_WINDOW && !out.contains(&t.window) {
                out.push(t.window.clone());
            }
        }
        out
    }

    /// Rótulo livre para uma janela nova.
    pub fn fresh_label(&self) -> String {
        (2..)
            .map(|n| format!("win-{n}"))
            .find(|l| {
                !self.items.iter().any(|t| &t.window == l)
                    && !self.windows.iter().any(|w| &w.label == l)
            })
            .unwrap_or_else(|| format!("win-{}", Uuid::new_v4().simple()))
    }

    /// Grava o estado que a janela `label` enviou: os itens dela (na ordem dela) e o ativo.
    ///
    /// Só atualiza e reordena; **nunca remove** itens que a janela não mencionou, porque um item pode
    /// estar chegando de outra janela e ainda não ter sido visto por ela. Remover é `remove_item`.
    /// `closed` são itens já removidos: uma gravação atrasada não pode ressuscitá-los. E um item que
    /// agora é de outra janela não é puxado de volta.
    ///
    /// `reconcile(guardado, recebido)` deixa o projeto proteger campos que a UI não pode alterar
    /// (por exemplo, um tipo ou um carimbo que só o Rust escreve): copie-os do guardado para o recebido.
    pub fn apply_window(
        &mut self,
        label: &str,
        items: Vec<Item>,
        active: Option<Uuid>,
        closed: &HashSet<Uuid>,
        reconcile: impl Fn(&Item, &mut Item),
    ) {
        let mut accepted: Vec<Item> = Vec::new();
        for mut t in items {
            if closed.contains(&t.id) {
                continue;
            }
            if let Some(stored) = self.items.iter().find(|s| s.id == t.id) {
                if stored.window != label {
                    continue;
                }
                reconcile(stored, &mut t);
            }
            t.window = label.to_string();
            accepted.push(t);
        }
        let ids: HashSet<Uuid> = accepted.iter().map(|t| t.id).collect();
        let (mine_rest, mut others): (Vec<Item>, Vec<Item>) = std::mem::take(&mut self.items)
            .into_iter()
            .filter(|t| !ids.contains(&t.id))
            .partition(|t| t.window == label);
        others.extend(accepted);
        others.extend(mine_rest);
        self.items = others;
        if let Some(a) = active
            && self.items.iter().any(|t| t.id == a && t.window == label)
        {
            self.set_active(label, Some(a));
        }
    }

    /// Passa o item para a janela `to` (com o estado mais recente que quem o tinha conhece) e o
    /// torna o ativo de lá. Se era o ativo da janela de origem, a origem fica com o primeiro que sobrar.
    pub fn move_item(&mut self, mut item: Item, to: &str) {
        let from = self
            .items
            .iter()
            .find(|t| t.id == item.id)
            .map(|t| t.window.clone());
        self.items.retain(|t| t.id != item.id);
        item.window = to.to_string();
        let id = item.id;
        self.items.push(item);
        self.set_active(to, Some(id));
        if let Some(from) = from
            && from != to
            && self.active_of(&from) == Some(id)
        {
            let next = self.items.iter().find(|t| t.window == from).map(|t| t.id);
            self.set_active(&from, next);
        }
    }

    pub fn remove_item(&mut self, id: Uuid) {
        self.items.retain(|t| t.id != id);
    }

    /// Desfaz um `move_item` cuja janela de destino não abriu, para o item não ficar numa janela que
    /// não existe. `origin` é a janela em que ele estava antes; `None` (item que acabou de nascer
    /// para a janela nova) o remove.
    pub fn undo_move(&mut self, item: Item, origin: Option<&str>) {
        match origin {
            Some(window) => self.move_item(item, window),
            None => self.remove_item(item.id),
        }
        self.prune_windows();
    }

    /// Descarta o registro de janelas flutuantes que ficaram sem itens.
    pub fn prune_windows(&mut self) {
        let alive: HashSet<String> = self.items.iter().map(|t| t.window.clone()).collect();
        // a principal é declarada no `tauri.conf.json`: o "no topo" dela vale mesmo sem itens
        self.windows
            .retain(|w| alive.contains(&w.label) || (w.label == MAIN_WINDOW && w.on_top));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(window: &str) -> Item {
        let mut t = Item::new(Uuid::new_v4());
        t.window = window.to_string();
        t
    }

    fn workspace(items: Vec<Item>) -> Workspace {
        Workspace {
            items,
            active: None,
            windows: vec![],
        }
    }

    fn no_reconcile(_: &Item, _: &mut Item) {}

    #[test]
    fn undo_move_returns_the_item_or_drops_a_newborn() {
        let a = item("main");
        let mut w = workspace(vec![a.clone()]);
        w.move_item(a.clone(), "win-2");
        w.undo_move(a.clone(), Some("main"));
        assert_eq!(w.window_items("main").len(), 1);
        assert!(w.floating_labels().is_empty());

        let new = item("main");
        w.move_item(new.clone(), "win-2");
        w.undo_move(new, None);
        assert_eq!(w.items.len(), 1);
    }

    #[test]
    fn old_state_without_window_field_puts_everything_in_main() {
        let id = Uuid::new_v4();
        let json = format!(r#"{{"active":"{id}","items":[{{"id":"{id}","title":"x"}}]}}"#);
        let w: Workspace = serde_json::from_str(&json).unwrap();
        assert_eq!(w.items[0].window, MAIN_WINDOW);
        assert_eq!(w.view_for(MAIN_WINDOW).items.len(), 1);
        assert!(w.view_for("win-2").items.is_empty());
    }

    #[test]
    fn project_fields_survive_a_round_trip_at_the_same_level() {
        let id = Uuid::new_v4();
        let json = format!(r#"{{"id":"{id}","title":"t","pinned":true,"cursor":7}}"#);
        let t: Item = serde_json::from_str(&json).unwrap();
        assert_eq!(t.extra.get("pinned"), Some(&serde_json::json!(true)));
        let back: serde_json::Value = serde_json::to_value(&t).unwrap();
        assert_eq!(back["cursor"], serde_json::json!(7));
        assert_eq!(back["window"], serde_json::json!(MAIN_WINDOW));
    }

    #[test]
    fn each_window_sees_only_its_own_items_and_active() {
        let (a, b, c) = (item("main"), item("win-2"), item("win-2"));
        let mut w = workspace(vec![a.clone(), b.clone(), c.clone()]);
        w.set_active("win-2", Some(c.id));
        let v = w.view_for("win-2");
        assert_eq!(
            v.items.iter().map(|t| t.id).collect::<Vec<_>>(),
            vec![b.id, c.id]
        );
        assert_eq!(v.active, Some(c.id));
        assert_eq!(w.view_for("main").active, Some(a.id));
        assert_eq!(w.floating_labels(), vec!["win-2".to_string()]);
    }

    #[test]
    fn apply_window_reorders_updates_and_never_removes() {
        let (a, b, c) = (item("main"), item("main"), item("main"));
        let other = item("win-2");
        let mut w = workspace(vec![a.clone(), other.clone(), b.clone(), c.clone()]);
        let mut a2 = a.clone();
        a2.extra.insert("cursor".into(), serde_json::json!(7));
        // a janela só mandou c, a (reordenados); b ainda não era conhecido por ela (chegando de fora)
        w.apply_window(
            "main",
            vec![c.clone(), a2],
            Some(c.id),
            &HashSet::new(),
            no_reconcile,
        );
        let main: Vec<Uuid> = w.window_items("main").iter().map(|t| t.id).collect();
        assert_eq!(main, vec![c.id, a.id, b.id], "b é mantido, no fim");
        assert_eq!(
            w.window_items("main")[1].extra.get("cursor"),
            Some(&serde_json::json!(7))
        );
        assert_eq!(
            w.window_items("win-2").len(),
            1,
            "outra janela não é tocada"
        );
        assert_eq!(w.active, Some(c.id));
    }

    #[test]
    fn reconcile_protects_fields_the_ui_must_not_change() {
        let mut locked = item("main");
        locked
            .extra
            .insert("kind".into(), serde_json::json!("fixed"));
        let mut w = workspace(vec![locked.clone()]);
        let mut forged = locked.clone();
        forged
            .extra
            .insert("kind".into(), serde_json::json!("other"));
        forged
            .extra
            .insert("note".into(), serde_json::json!("novo"));
        let keep_kind = |stored: &Item, incoming: &mut Item| {
            if let Some(k) = stored.extra.get("kind") {
                incoming.extra.insert("kind".into(), k.clone());
            }
        };
        w.apply_window("main", vec![forged], None, &HashSet::new(), keep_kind);
        let got = &w.window_items("main")[0];
        assert_eq!(got.extra.get("kind"), Some(&serde_json::json!("fixed")));
        assert_eq!(
            got.extra.get("note"),
            Some(&serde_json::json!("novo")),
            "o resto é atualizado"
        );
    }

    #[test]
    fn stale_save_cannot_resurrect_closed_or_steal_moved_items() {
        let (a, b) = (item("main"), item("main"));
        let mut w = workspace(vec![a.clone(), b.clone()]);
        w.move_item(b.clone(), "win-2");
        let closed: HashSet<Uuid> = [a.id].into_iter().collect();
        w.remove_item(a.id);
        // gravação atrasada da principal, ainda com os dois
        w.apply_window(
            "main",
            vec![a.clone(), b.clone()],
            None,
            &closed,
            no_reconcile,
        );
        assert!(w.window_items("main").is_empty());
        assert_eq!(w.window_items("win-2").len(), 1);
    }

    #[test]
    fn move_item_updates_state_and_fixes_active_of_both_windows() {
        let (a, b) = (item("main"), item("main"));
        let mut w = workspace(vec![a.clone(), b.clone()]);
        w.active = Some(a.id);
        let mut moved = a.clone();
        moved.extra.insert("cursor".into(), serde_json::json!(42));
        w.move_item(moved, "win-2");
        assert_eq!(
            w.window_items("win-2")[0].extra.get("cursor"),
            Some(&serde_json::json!(42))
        );
        assert_eq!(w.active_of("win-2"), Some(a.id));
        assert_eq!(
            w.active_of("main"),
            Some(b.id),
            "a origem fica com o que sobrou"
        );
    }

    #[test]
    fn fresh_label_skips_labels_in_use_and_prune_drops_empty_windows() {
        let mut w = workspace(vec![item("win-2"), item("win-3")]);
        assert_eq!(w.fresh_label(), "win-4");
        w.set_active("win-9", None);
        w.set_geometry(
            "win-2",
            Geometry {
                x: 1,
                y: 2,
                w: 300,
                h: 200,
            },
        );
        w.prune_windows();
        assert_eq!(w.windows.len(), 1);
        assert_eq!(w.geometry_of("win-2").map(|g| g.w), Some(300));
    }

    #[test]
    fn layout_is_kept_per_window_and_old_states_have_none() {
        let mut w = workspace(vec![item("main")]);
        assert_eq!(w.layout_of("main"), None);
        let l = serde_json::json!({"root": {"t": "leaf", "g": 0}});
        w.set_layout("main", Some(l.clone()));
        assert_eq!(w.layout_of("main"), Some(l));
        assert_eq!(w.layout_of("win-2"), None);
        let json = serde_json::to_string(&w).unwrap();
        let back: Workspace = serde_json::from_str(&json).unwrap();
        assert_eq!(back, w);
        w.prune_windows();
        assert!(
            w.layout_of("main").is_some(),
            "janela com itens mantém a grade"
        );
    }

    #[test]
    fn empty_workspace_is_detected_and_fresh_items_have_distinct_ids() {
        assert!(Workspace::default().is_empty());
        assert!(!workspace(vec![item("main")]).is_empty());
        let (a, b) = (Item::fresh(), Item::fresh());
        assert_ne!(a.id, b.id);
        assert_eq!(a.window, MAIN_WINDOW);
    }

    #[test]
    fn window_flags_are_remembered_and_old_states_default_to_off() {
        let a = item("win-2");
        let mut w = workspace(vec![a]);
        w.set_on_top("win-2", false);
        assert!(w.windows.is_empty());
        w.set_on_top("win-2", true);
        w.set_frameless("win-2", true);
        let json = serde_json::to_string(&w).unwrap();
        let back: Workspace = serde_json::from_str(&json).unwrap();
        assert!(back.on_top_of("win-2") && back.frameless_of("win-2"));
        w.set_on_top("win-2", false);
        w.set_frameless("win-2", false);
        let json = serde_json::to_string(&w).unwrap();
        assert!(!json.contains("on_top") && !json.contains("frameless"));
    }

    #[test]
    fn prune_keeps_the_main_window_flag_even_without_items() {
        let mut w = workspace(vec![]);
        w.set_on_top(MAIN_WINDOW, true);
        w.set_on_top("win-2", true);
        w.prune_windows();
        assert!(w.on_top_of(MAIN_WINDOW));
        assert!(!w.on_top_of("win-2"));
    }
}
