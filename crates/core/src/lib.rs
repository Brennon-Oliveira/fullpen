//! Núcleo do app: modelo, sessão e persistência. Sem dependência de UI nem de Tauri.

pub mod abrir_pacote;
pub mod app_info;
pub mod atomic;
pub mod cadernos;
pub mod changelog;
pub mod error;
pub mod escrita;
pub mod exportar;
pub mod importar;
pub mod migrate;
pub mod model;
pub mod pastas;
pub mod sdocx;
pub mod sincronizar;
pub mod store;
pub mod textos;
pub mod tinta;
pub mod windows;

pub use atomic::write_atomic;
pub use error::{Error, IoContext, Result};
pub use migrate::migrate_session;
pub use model::{CURRENT_VERSION, Session};
pub use store::Store;
pub use windows::{Geometry, Item, MAIN_WINDOW, WindowState, Workspace};
