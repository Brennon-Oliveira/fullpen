// Leitura da escrita à mão pelo reconhecedor do próprio Windows (`InkAnalyzer`): nada a distribuir
// junto, sem rede, no idioma do sistema.
//
// Um fio só lê os cadernos em segundo plano e guarda o texto para a pesquisa. Ele espera a pessoa
// parar de escrever, inclusive entre um bloco e outro: reconhecer ocupa o processador, e a tinta tem
// a vez.

use crate::commands::cadernos::ARQUIVOS;
use crate::error::{IpcError, IpcResult};
use crate::lock::lock;
use crate::state::AppState;
use app_core::Store;
use app_core::cadernos;
use app_core::escrita::{self as nucleo, Caminho, Indice, Lido, Linha};
use std::collections::HashSet;
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

/// Evento para todas as janelas: a escrita de um caderno foi lida (o dado é a id dele).
pub const EVENTO_LIDA: &str = "escrita-lida";

/// Quanto tempo sem traço novo conta como pausa.
const SOSSEGO: Duration = Duration::from_millis(2500);

struct Fila {
    /// O último a entrar é o primeiro a ser lido.
    cadernos: Vec<Uuid>,
    lendo: Option<Uuid>,
    mexida: Instant,
}

pub struct Leitor {
    fila: Mutex<Fila>,
    aviso: Condvar,
    indice: Mutex<Indice>,
}

impl Default for Leitor {
    fn default() -> Self {
        Self {
            fila: Mutex::new(Fila {
                cadernos: Vec::new(),
                lendo: None,
                mexida: Instant::now(),
            }),
            aviso: Condvar::new(),
            indice: Mutex::default(),
        }
    }
}

impl Leitor {
    /// A tinta deste caderno mudou.
    pub fn mexeu(&self, id: Uuid) -> IpcResult<()> {
        let mut f = lock(&self.fila)?;
        f.mexida = Instant::now();
        f.cadernos.retain(|c| *c != id);
        f.cadernos.push(id);
        self.aviso.notify_one();
        Ok(())
    }

    /// Quantos cadernos ainda serão lidos. `so`: conta só este.
    pub fn faltam(&self, so: Option<Uuid>) -> IpcResult<usize> {
        let f = lock(&self.fila)?;
        Ok(f.cadernos
            .iter()
            .chain(&f.lendo)
            .filter(|id| so.is_none_or(|s| s == **id))
            .collect::<HashSet<_>>()
            .len())
    }

    pub fn indice(&self) -> IpcResult<MutexGuard<'_, Indice>> {
        lock(&self.indice)
    }

    /// Espera a pausa na escrita.
    fn sossegar(&self) -> IpcResult<MutexGuard<'_, Fila>> {
        loop {
            let f = lock(&self.fila)?;
            let resta = SOSSEGO.saturating_sub(f.mexida.elapsed());
            if resta.is_zero() {
                return Ok(f);
            }
            drop(f);
            std::thread::sleep(resta);
        }
    }

    /// O próximo caderno a ler. Só volta quando há um e a pessoa parou de escrever.
    fn proximo(&self) -> IpcResult<Uuid> {
        loop {
            let mut f = self.sossegar()?;
            f.lendo = None;
            if let Some(id) = f.cadernos.pop() {
                f.lendo = Some(id);
                return Ok(id);
            }
            drop(self.aviso.wait(f).map_err(|_| IpcError::lock_poisoned())?);
        }
    }
}

/// Lê o que mudou na escrita de um caderno. Verdadeiro se havia o que gravar.
fn atualizar(
    store: &Store,
    id: Uuid,
    ler: impl Fn(&[Caminho]) -> IpcResult<Vec<Linha>>,
    pausa: impl Fn() -> IpcResult<()>,
) -> IpcResult<bool> {
    let (marca, tinta) = {
        let _guarda = lock(&ARQUIVOS)?;
        let Some(marca) = nucleo::marca_da_tinta(store, id) else {
            return Ok(false);
        };
        (marca, cadernos::ler_tinta(store, id)?)
    };
    let antes = nucleo::ler(store, id).map(|e| e.blocos).unwrap_or_default();
    let mut blocos = Vec::new();
    for b in nucleo::dividir(nucleo::caminhos(&tinta)?) {
        let linhas = match antes.iter().find(|a| a.marca == b.marca) {
            Some(a) => a.linhas.clone(),
            None => {
                pausa()?;
                match ler(&b.tracos) {
                    Ok(l) => l,
                    // o resto do caderno continua pesquisável; sem a marca dele na lista, o bloco
                    // volta ao reconhecedor na próxima edição do caderno
                    Err(e) => {
                        eprintln!("não foi possível ler um trecho da escrita: {e}");
                        continue;
                    }
                }
            }
        };
        blocos.push(Lido {
            marca: b.marca,
            linhas,
        });
    }
    let _guarda = lock(&ARQUIVOS)?;
    nucleo::gravar(store, id, marca, blocos)?;
    Ok(true)
}

/// Põe na fila o que ainda não foi lido e liga o fio que lê.
pub fn comecar(app: AppHandle) -> std::io::Result<()> {
    std::thread::Builder::new()
        .name("escrita".into())
        .spawn(move || {
            if !disponivel() {
                return;
            }
            if let Err(e) = ler_sempre(&app) {
                eprintln!("a leitura da escrita parou: {e}");
            }
        })?;
    Ok(())
}

fn ler_sempre(app: &AppHandle) -> IpcResult<()> {
    let leitor = app.state::<Leitor>();
    let store = &app.state::<AppState>().store;
    {
        // antes do que a pessoa já tiver mexido, que é lido primeiro
        let atrasados = nucleo::atrasados(store)?;
        let mut f = lock(&leitor.fila)?;
        let novos: Vec<Uuid> = atrasados
            .into_iter()
            .rev()
            .filter(|id| !f.cadernos.contains(id))
            .collect();
        f.cadernos.splice(0..0, novos);
    }
    loop {
        let id = leitor.proximo()?;
        let pausa = || leitor.sossegar().map(drop);
        match atualizar(store, id, reconhecer, pausa) {
            Ok(true) => {
                let _ = app.emit(EVENTO_LIDA, id.to_string());
            }
            Ok(false) => {}
            // excluído no meio do caminho, ou ilegível: tenta de novo na próxima vez que mudar
            Err(e) => eprintln!("não foi possível ler a escrita de um caderno: {e}"),
        }
    }
}

pub use sistema::disponivel;

/// As linhas escritas nestes traços, que devem vir na ordem em que foram feitos.
///
/// O idioma do reconhecedor é o do teclado ativo no fio que o cria. Um fio novo começa sempre no
/// idioma padrão da pessoa; no da janela, ligar por um momento um teclado russo faria a nota inteira
/// sair em cirílico.
pub fn reconhecer(tracos: &[Caminho]) -> IpcResult<Vec<Linha>> {
    if tracos.is_empty() {
        return Ok(Vec::new());
    }
    std::thread::scope(|s| {
        s.spawn(|| sistema::reconhecer(tracos))
            .join()
            .map_err(|_| IpcError::internal("o reconhecedor de escrita falhou"))?
    })
}

#[cfg(windows)]
mod sistema {
    use super::{Caminho, IpcError, IpcResult, Linha};
    use app_core::escrita::{OUTRAS_MAX, Palavra, escala_de_leitura};
    use windows::Foundation::Point;
    use windows::UI::Input::Inking::Analysis::{
        IInkAnalysisNode, InkAnalysisInkWord, InkAnalysisLine, InkAnalysisNodeKind, InkAnalyzer,
    };
    use windows::UI::Input::Inking::{InkRecognizerContainer, InkStrokeBuilder};
    use windows::core::{Interface, RuntimeType};
    use windows_collections::{IIterable, IVectorView};

    pub fn disponivel() -> bool {
        InkRecognizerContainer::new()
            .and_then(|c| c.GetRecognizers()?.Size())
            .is_ok_and(|n| n > 0)
    }

    pub fn reconhecer(tracos: &[Caminho]) -> IpcResult<Vec<Linha>> {
        ler(tracos).map_err(IpcError::internal)
    }

    fn ler(tracos: &[Caminho]) -> windows::core::Result<Vec<Linha>> {
        // f32 perde a precisão longe da origem: os pontos vão relativos ao canto do que se lê
        let todos = || tracos.iter().flat_map(|t| &t.pontos);
        let x0 = todos().map(|p| p[0]).fold(f64::INFINITY, f64::min);
        let y0 = todos().map(|p| p[1]).fold(f64::INFINITY, f64::min);
        let k = escala_de_leitura(tracos);
        let analisador = InkAnalyzer::new()?;
        let construtor = InkStrokeBuilder::new()?;
        for t in tracos {
            let mut pontos: Vec<Point> = t
                .pontos
                .iter()
                .map(|p| Point {
                    X: ((p[0] - x0) * k) as f32,
                    Y: ((p[1] - y0) * k) as f32,
                })
                .collect();
            // um pingo tem um ponto só, e o reconhecedor quer pelo menos dois
            if let [p] = pontos[..] {
                pontos.push(Point { X: p.X + 0.5, ..p });
            }
            if pontos.is_empty() {
                continue;
            }
            let pontos: IIterable<Point> = pontos.into();
            analisador.AddDataForStroke(&construtor.CreateStroke(&pontos)?)?;
        }
        analisador.AnalyzeAsync()?.join()?;
        lista(
            analisador
                .AnalysisRoot()?
                .FindNodes(InkAnalysisNodeKind::Line),
        )?
        .into_iter()
        .map(|no| {
            let mut palavras = Vec::new();
            juntar(&no, &mut palavras)?;
            for p in &mut palavras {
                let c = &mut p.caixa;
                *c = [c[0] / k + x0, c[1] / k + y0, c[2] / k + x0, c[3] / k + y0];
            }
            Ok(Linha {
                texto: no
                    .cast::<InkAnalysisLine>()?
                    .RecognizedText()?
                    .to_string_lossy(),
                palavras,
            })
        })
        .collect()
    }

    /// O sistema devolve "nada" no lugar de uma lista vazia, e isso chega como erro de código zero.
    fn lista<T: RuntimeType + 'static>(
        r: windows::core::Result<IVectorView<T>>,
    ) -> windows::core::Result<Vec<T>> {
        match r {
            Ok(v) => Ok(v.into_iter().collect()),
            Err(e) if e.code().is_ok() => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    /// As palavras de um nó e do que há dentro dele, em ordem.
    fn juntar(no: &IInkAnalysisNode, out: &mut Vec<Palavra>) -> windows::core::Result<()> {
        if no.Kind()? != InkAnalysisNodeKind::InkWord {
            for f in lista(no.Children())? {
                juntar(&f, out)?;
            }
            return Ok(());
        }
        let p = no.cast::<InkAnalysisInkWord>()?;
        let texto = p.RecognizedText()?.to_string_lossy();
        let outras = lista(p.TextAlternates())?
            .into_iter()
            .map(|o| o.to_string_lossy())
            .filter(|o| *o != texto)
            .take(OUTRAS_MAX)
            .collect();
        let r = no.BoundingRect()?;
        let (x, y) = (f64::from(r.X), f64::from(r.Y));
        out.push(Palavra {
            texto,
            outras,
            caixa: [x, y, x + f64::from(r.Width), y + f64::from(r.Height)],
        });
        Ok(())
    }
}

#[cfg(not(windows))]
mod sistema {
    use super::{Caminho, IpcError, IpcResult, Linha};

    pub fn disponivel() -> bool {
        false
    }
    pub fn reconhecer(_tracos: &[Caminho]) -> IpcResult<Vec<Linha>> {
        Err(IpcError::HandwritingUnavailable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use app_core::cadernos::{Papel, Tipo};
    use app_core::tinta;
    use std::cell::Cell;

    fn escrever(s: &Store, id: Uuid, traco: u32, y: f64) {
        let (mut t, mut l) = (Vec::new(), Vec::new());
        let p = [[0.0, 0.0, 1.0, 1.0, 0.0], [10.0, 20.0, 1.0, 1.0, 8.0]];
        tinta::codificar_traco(&mut t, traco, 0, 0, 2.0, (0.0, y), &p);
        tinta::lote_gravar(&mut l, &t).unwrap();
        cadernos::acrescentar_tinta(s, id, &l).unwrap();
    }

    #[test]
    fn so_o_trecho_mexido_volta_ao_reconhecedor() {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        let id = cadernos::criar(&s, "", Tipo::Infinita, Papel::Liso, 5)
            .unwrap()
            .id;
        let vezes = Cell::new(0);
        let ler = |_: &[Caminho]| {
            vezes.set(vezes.get() + 1);
            Ok(Vec::new())
        };
        let passo = || {
            vezes.set(0);
            let r = atualizar(&s, id, ler, || Ok(())).unwrap();
            (r, vezes.get())
        };
        assert_eq!(passo(), (false, 0));
        escrever(&s, id, 1, 0.0);
        escrever(&s, id, 2, 1000.0);
        assert_eq!(passo(), (true, 2));
        assert!(nucleo::atrasados(&s).unwrap().is_empty());
        escrever(&s, id, 3, 1005.0);
        assert_eq!(passo(), (true, 1));
    }

    #[test]
    fn um_trecho_que_falha_nao_leva_o_caderno_junto() {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path());
        let id = cadernos::criar(&s, "", Tipo::Infinita, Papel::Liso, 5)
            .unwrap()
            .id;
        escrever(&s, id, 1, 0.0);
        escrever(&s, id, 2, 1000.0);
        let ler = |t: &[Caminho]| match t[0].id {
            1 => Err(IpcError::internal("x")),
            _ => Ok(Vec::new()),
        };
        assert!(atualizar(&s, id, ler, || Ok(())).unwrap());
        assert_eq!(nucleo::ler(&s, id).unwrap().blocos.len(), 1);
    }

    /// Lê os cadernos de uma pasta de dados de verdade, sem gravar nada, e mostra só contagens:
    /// `FULLPEN_AMOSTRAS=<pasta> cargo test -p fullpen -- --ignored --nocapture amostras`
    #[test]
    #[ignore = "precisa de uma pasta de dados"]
    fn amostras() {
        let s = Store::open(std::env::var("FULLPEN_AMOSTRAS").unwrap());
        for c in cadernos::listar(&s).unwrap() {
            let bytes = cadernos::ler_tinta(&s, c.id).unwrap();
            let blocos = nucleo::dividir(nucleo::caminhos(&bytes).unwrap());
            let (mut pior, mut falhas, mut linhas) = (Duration::ZERO, 0, Vec::new());
            let t0 = Instant::now();
            for b in &blocos {
                let t = Instant::now();
                match reconhecer(&b.tracos) {
                    Ok(l) => linhas.extend(l),
                    Err(_) => falhas += 1,
                }
                pior = pior.max(t.elapsed());
            }
            let palavras: usize = linhas.iter().map(|l| l.palavras.len()).sum();
            println!(
                "{}: {} blocos ({falhas} falhas), {} linhas, {palavras} palavras, {:?} (pior {pior:?})",
                &c.id.to_string()[..4],
                blocos.len(),
                linhas.len(),
                t0.elapsed()
            );
        }
    }

    #[test]
    fn o_ultimo_mexido_e_lido_primeiro_e_depois_da_pausa() {
        let l = Leitor::default();
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        for id in [a, b, a] {
            l.mexeu(id).unwrap();
        }
        assert_eq!(l.faltam(None).unwrap(), 2);
        let t = Instant::now();
        assert_eq!(l.proximo().unwrap(), a);
        assert!(t.elapsed() > SOSSEGO / 2);
        assert_eq!(l.faltam(None).unwrap(), 2);
        assert_eq!(l.faltam(Some(b)).unwrap(), 1);
        assert_eq!(l.proximo().unwrap(), b);
        assert_eq!(l.faltam(None).unwrap(), 1);
    }

    /// Riscos soltos bastam para provar o caminho até o sistema: o que ele lê depende do idioma.
    #[test]
    #[cfg(windows)]
    fn o_reconhecedor_devolve_as_caixas_no_mundo() {
        if !disponivel() {
            return;
        }
        // "ll" escrito longe da origem
        let l = |id, x: f64| Caminho {
            id,
            pontos: (0..20)
                .map(|i| [1e6 + x, 5e5 + f64::from(i) * 2.0])
                .collect(),
        };
        let linhas = reconhecer(&[l(1, 0.0), l(2, 14.0)]).unwrap();
        for p in linhas.iter().flat_map(|l| &l.palavras) {
            assert!((p.caixa[0] - 1e6).abs() < 30.0 && (p.caixa[1] - 5e5).abs() < 30.0);
        }
        assert!(reconhecer(&[]).unwrap().is_empty());
    }
}
