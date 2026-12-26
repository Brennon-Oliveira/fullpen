// Comandos IPC da sincronização com o Google Drive. A regra mora em `app_core::sincronizar` e o
// cliente em `crate::drive`; aqui só se adapta. Tudo que fala com a rede roda fora da thread da UI.

use super::cadernos::{agora_ms, em_segundo_plano};
use crate::dev::DEV_BUILD;
use crate::drive::Config;
use crate::drive::cofre::Cofre;
#[cfg(not(any(windows, mobile)))]
use crate::drive::cofre::CofreMemoria;
use crate::drive::oauth;
use crate::drive::servico::{Servico, Status, definir_ligada};
use crate::error::{IpcError, IpcResult};
use crate::state::AppState;
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// Para todas as janelas: o estado da sincronização mudou (o dado é o `Status`).
pub const EVENTO_ESTADO: &str = "sync-estado";
/// Para todas as janelas: a rodada mexeu em cadernos daqui (o dado é `Mudou`); refaça a biblioteca.
pub const EVENTO_MUDOU: &str = "sync-mudou";

const A_CADA: Duration = Duration::from_secs(60);
const LIMITE_LOGIN: Duration = Duration::from_secs(180);

pub struct Sincronia {
    pub servico: Servico,
    acordar: (Mutex<bool>, Condvar),
}

impl Sincronia {
    /// `dados` é a pasta de dados do app: no celular, onde o token fica (no Windows, ele vai para o
    /// Gerenciador de Credenciais e a pasta não é usada).
    pub fn novo(dados: &Path) -> Self {
        Self {
            servico: Servico::novo(cofre(dados)),
            acordar: (Mutex::new(false), Condvar::new()),
        }
    }

    fn chamar(&self) {
        if let Ok(mut g) = self.acordar.0.lock() {
            *g = true;
            self.acordar.1.notify_all();
        }
    }
}

#[cfg(windows)]
fn cofre(_dados: &Path) -> Arc<dyn Cofre> {
    Arc::new(crate::drive::cofre::CofreWindows::novo(if DEV_BUILD {
        "fullpen-dev"
    } else {
        "fullpen"
    }))
}

#[cfg(mobile)]
fn cofre(dados: &Path) -> Arc<dyn Cofre> {
    Arc::new(crate::drive::cofre::CofreArquivo::novo(
        dados.join("drive.token"),
    ))
}

#[cfg(not(any(windows, mobile)))]
fn cofre(_dados: &Path) -> Arc<dyn Cofre> {
    Arc::new(CofreMemoria::default())
}

fn config() -> Option<Config> {
    Config::google(DEV_BUILD)
}

/// Os cadernos abertos em abas de qualquer janela (a sessão guarda a id de cada um).
fn abertos(st: &AppState) -> Vec<uuid::Uuid> {
    st.with_session(|s| {
        s.workspace
            .items
            .iter()
            .filter_map(|i| uuid::Uuid::parse_str(i.extra.get("caderno")?.as_str()?).ok())
            .collect()
    })
    .unwrap_or_default()
}

/// Uma rodada, avisando as janelas.
fn rodada(app: &AppHandle) -> Status {
    let (s, st) = (app.state::<Sincronia>(), app.state::<AppState>());
    let _ = app.emit(EVENTO_ESTADO, Status::Sincronizando);
    let (status, mudou) = s
        .servico
        .rodar(&st.store, config().as_ref(), agora_ms(), &abertos(&st));
    let _ = app.emit(EVENTO_ESTADO, &status);
    if mudou.baixou + mudou.conflitos + mudou.para_lixeira > 0 {
        let _ = app.emit(EVENTO_MUDOU, &mudou);
    }
    status
}

/// O fio que sincroniza de tempos em tempos e quando alguém o chama. Só age se estiver ligada.
pub fn comecar(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            let s = app.state::<Sincronia>();
            let ligada = crate::drive::servico::ligada(&app.state::<AppState>().store);
            if ligada {
                rodada(&app);
            }
            let (m, cv) = &s.acordar;
            let Ok(g) = m.lock() else { return };
            let Ok((mut g, _)) = cv.wait_timeout_while(g, A_CADA, |c| !*c) else {
                return;
            };
            *g = false;
        }
    });
}

#[tauri::command]
pub fn sync_estado(app: AppHandle) -> Status {
    let (s, st) = (app.state::<Sincronia>(), app.state::<AppState>());
    match s.servico.status() {
        // antes da primeira rodada, o estado de repouso
        Status::Desligada | Status::Indisponivel => s.servico.repouso(&st.store, config().as_ref()),
        outro => outro,
    }
}

/// Celular: o Google volta para este endereço do próprio app (o cliente Android não aceita 127.0.0.1).
#[cfg(mobile)]
pub const REDIRECT_CELULAR: &str = "com.branaos.fullpen:/oauth2redirect";

#[cfg(mobile)]
fn tentar(cfg: &Config) -> IpcResult<oauth::Tentativa> {
    Ok(oauth::iniciar_esquema(cfg, REDIRECT_CELULAR))
}

#[cfg(not(mobile))]
fn tentar(cfg: &Config) -> IpcResult<oauth::Tentativa> {
    oauth::iniciar(cfg).map_err(|e| IpcError::internal(format!("{e:?}")))
}

fn motivo(e: &impl std::fmt::Debug) -> String {
    format!("{e:?}")
}

/// Abre o navegador no login do Google, espera a volta e liga a sincronização.
#[tauri::command]
pub async fn sync_entrar(app: AppHandle) -> IpcResult<Status> {
    let cfg = config().ok_or_else(|| IpcError::invalid("sync_indisponivel"))?;
    let tentativa = tentar(&cfg)?;
    crate::util::open_url(&app, &tentativa.url)
        .map_err(|e| IpcError::login("abrir", motivo(&e)))?;
    em_segundo_plano(app, move |app| {
        let s = app.state::<Sincronia>();
        let codigo = tentativa
            .aguardar(LIMITE_LOGIN)
            .map_err(|e| IpcError::login("volta", format!("{e:?}")))?;
        tentativa
            .trocar(&cfg, &codigo, s.servico.cofre.as_ref())
            .map_err(|e| IpcError::login("troca", format!("{e:?}")))?;
        definir_ligada(&app.state::<AppState>().store, true)
            .map_err(|e| IpcError::login("ligar", motivo(&e)))?;
        Ok(rodada(app))
    })
    .await
}

/// Desliga e esquece o login. Os cadernos e o que já está no Drive ficam como estão.
#[tauri::command]
pub async fn sync_sair(app: AppHandle) -> IpcResult<Status> {
    em_segundo_plano(app, |app| {
        let (s, st) = (app.state::<Sincronia>(), app.state::<AppState>());
        s.servico.cofre.apagar();
        definir_ligada(&st.store, false)?;
        let novo = s.servico.repouso(&st.store, config().as_ref());
        let _ = app.emit(EVENTO_ESTADO, &novo);
        Ok(novo)
    })
    .await
}

/// Pede uma rodada já, sem esperar o relógio.
#[tauri::command]
pub fn sync_agora(app: AppHandle, sincronia: State<Sincronia>) -> IpcResult<()> {
    let _ = app;
    sincronia.chamar();
    Ok(())
}
