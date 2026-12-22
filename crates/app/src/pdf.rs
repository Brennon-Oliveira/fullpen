// Leitura de PDF pela API do próprio Windows (`Windows.Data.Pdf`): nada a distribuir junto e
// atualizada com o sistema. Tudo aqui bloqueia: chame de `spawn_blocking`, nunca da thread da UI.
//
// O documento é carregado inteiro na memória. Abrir pelo caminho deixaria o arquivo preso, e o
// caderno não poderia ir para a lixeira enquanto estivesse aberto.

use crate::error::{IpcError, IpcResult};
use crate::lock::lock;
use app_core::cadernos::Pagina;
use std::path::Path;
use std::sync::Mutex;
use uuid::Uuid;

/// Quantos documentos ficam abertos. Reabrir custa pouco; a memória é a do arquivo.
const ABERTOS_MAX: usize = 4;
/// Teto de um bloco, por segurança: a interface pede blocos bem menores.
const LADO_MAX: u32 = 4096;

/// O pedaço da página a desenhar (em unidades da página, 1/96 de polegada) e o tamanho em pixels.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recorte {
    pub x: f32,
    pub y: f32,
    pub largura: f32,
    pub altura: f32,
    pub largura_px: u32,
    pub altura_px: u32,
}

impl Recorte {
    fn conferir(&self) -> IpcResult<()> {
        let medidas = [self.x, self.y, self.largura, self.altura];
        let ok = medidas.iter().all(|v| v.is_finite() && *v >= 0.0)
            && self.largura > 0.0
            && self.altura > 0.0
            && (1..=LADO_MAX).contains(&self.largura_px)
            && (1..=LADO_MAX).contains(&self.altura_px);
        if ok {
            Ok(())
        } else {
            Err(IpcError::invalid("recorte de página inválido"))
        }
    }
}

/// O caderno e qual dos PDFs dele (`cadernos::Fonte::arquivo`).
pub type Chave = (Uuid, u32);

/// Documentos abertos, do usado por último ao mais antigo.
#[derive(Default)]
pub struct Pdfs {
    abertos: Mutex<Vec<(Chave, Documento)>>,
}

impl Pdfs {
    pub fn esquecer(&self, id: Uuid) -> IpcResult<()> {
        lock(&self.abertos)?.retain(|((i, _), _)| *i != id);
        Ok(())
    }

    fn documento(&self, id: Chave, caminho: &Path) -> IpcResult<Documento> {
        {
            let mut abertos = lock(&self.abertos)?;
            if let Some(i) = abertos.iter().position(|(d, _)| *d == id) {
                let achado = abertos.remove(i);
                abertos.insert(0, achado);
                return Ok(abertos[0].1.clone());
            }
        }
        // lê e abre sem segurar a trava; se dois pedidos chegarem juntos, vale o último
        let bytes = std::fs::read(caminho).map_err(|e| IpcError::io(caminho, e))?;
        let doc = Documento::abrir(&bytes)?;
        let mut abertos = lock(&self.abertos)?;
        abertos.retain(|(d, _)| *d != id);
        abertos.insert(0, (id, doc.clone()));
        abertos.truncate(ABERTOS_MAX);
        Ok(doc)
    }

    /// Desenha um pedaço da página e devolve a imagem em BMP (sem o custo de comprimir: ela só
    /// atravessa a ponte e vira textura).
    pub fn bloco(&self, id: Chave, caminho: &Path, pagina: u32, r: Recorte) -> IpcResult<Vec<u8>> {
        r.conferir()?;
        self.documento(id, caminho)?.desenhar(pagina, r)
    }
}

pub use sistema::Documento;

#[cfg(windows)]
mod sistema {
    use super::{IpcError, IpcResult, Pagina, Recorte};
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Foundation::Rect;
    use windows::Graphics::Imaging::BitmapEncoder;
    use windows::Storage::Streams::{DataReader, DataWriter, InMemoryRandomAccessStream};

    /// `HRESULT_FROM_WIN32(ERROR_WRONG_PASSWORD)`.
    const SENHA: i32 = 0x8007_052B_u32 as i32;

    #[derive(Clone)]
    pub struct Documento(PdfDocument);

    impl Documento {
        pub fn abrir(bytes: &[u8]) -> IpcResult<Self> {
            let abrir = || -> windows::core::Result<PdfDocument> {
                let fluxo = InMemoryRandomAccessStream::new()?;
                let w = DataWriter::CreateDataWriter(&fluxo)?;
                w.WriteBytes(bytes)?;
                w.StoreAsync()?.join()?;
                w.DetachStream()?;
                fluxo.Seek(0)?;
                PdfDocument::LoadFromStreamAsync(&fluxo)?.join()
            };
            abrir().map(Self).map_err(|e| {
                if e.code().0 == SENHA {
                    IpcError::PdfProtected
                } else {
                    IpcError::PdfInvalid {
                        detail: e.to_string(),
                    }
                }
            })
        }

        pub fn paginas(&self) -> IpcResult<Vec<Pagina>> {
            let medir = || -> windows::core::Result<Vec<Pagina>> {
                (0..self.0.PageCount()?)
                    .map(|i| {
                        let t = self.0.GetPage(i)?.Size()?;
                        Ok(Pagina::nova(t.Width, t.Height))
                    })
                    .collect()
            };
            medir().map_err(|e| IpcError::PdfInvalid {
                detail: e.to_string(),
            })
        }

        pub fn desenhar(&self, pagina: u32, r: Recorte) -> IpcResult<Vec<u8>> {
            let desenhar = || -> windows::core::Result<Vec<u8>> {
                let p = self.0.GetPage(pagina)?;
                let o = PdfPageRenderOptions::new()?;
                o.SetSourceRect(Rect {
                    X: r.x,
                    Y: r.y,
                    Width: r.largura,
                    Height: r.altura,
                })?;
                o.SetDestinationWidth(r.largura_px)?;
                o.SetDestinationHeight(r.altura_px)?;
                // a página é papel: o alto contraste do sistema não a inverte
                o.SetIsIgnoringHighContrast(true)?;
                o.SetBitmapEncoderId(BitmapEncoder::BmpEncoderId()?)?;
                let saida = InMemoryRandomAccessStream::new()?;
                p.RenderWithOptionsToStreamAsync(&saida, &o)?.join()?;
                let tam = u32::try_from(saida.Size()?).unwrap_or(u32::MAX);
                let leitor = DataReader::CreateDataReader(&saida.GetInputStreamAt(0)?)?;
                leitor.LoadAsync(tam)?.join()?;
                let mut bytes = vec![0u8; tam as usize];
                leitor.ReadBytes(&mut bytes)?;
                Ok(bytes)
            };
            desenhar().map_err(IpcError::internal)
        }
    }
}

/// Fora do Windows o núcleo e a interface compilam, mas não há leitor de PDF.
#[cfg(not(windows))]
mod sistema {
    use super::{IpcError, IpcResult, Pagina, Recorte};

    #[derive(Clone)]
    pub struct Documento;

    impl Documento {
        pub fn abrir(_bytes: &[u8]) -> IpcResult<Self> {
            Err(IpcError::PdfInvalid {
                detail: "sem leitor de PDF neste sistema".into(),
            })
        }
        pub fn paginas(&self) -> IpcResult<Vec<Pagina>> {
            Ok(Vec::new())
        }
        pub fn desenhar(&self, _pagina: u32, _r: Recorte) -> IpcResult<Vec<u8>> {
            Err(IpcError::internal("sem leitor de PDF neste sistema"))
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// PDF mínimo: `n` páginas de 200x100 pt com um retângulo preto no quarto inferior esquerdo.
    pub fn pdf(n: usize) -> Vec<u8> {
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut pos = Vec::new();
        let filhos: String = (0..n).map(|i| format!("{} 0 R ", i + 4)).collect();
        let desenho = "0 0 0 rg 0 0 100 50 re f";
        let mut objs = vec![
            "<</Type/Catalog/Pages 2 0 R>>".to_string(),
            format!("<</Type/Pages/Count {n}/Kids[{filhos}]>>"),
            format!("<</Length {}>>stream\n{desenho}\nendstream", desenho.len()),
        ];
        objs.extend((0..n).map(|_| {
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 3 0 R>>".to_string()
        }));
        for (i, o) in objs.iter().enumerate() {
            pos.push(out.len());
            out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", pos.len() + 1).bytes());
        for p in &pos {
            out.extend(format!("{p:010} 00000 n \n").bytes());
        }
        out.extend(
            format!(
                "trailer<</Size {}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF",
                pos.len() + 1
            )
            .bytes(),
        );
        out
    }

    /// Cor (B, G, R) do pixel em um BMP de 32 bits, contando do alto.
    fn pixel(bmp: &[u8], x: usize, y: usize) -> [u8; 3] {
        let i32_em = |i: usize| i32::from_le_bytes(bmp[i..i + 4].try_into().expect("4 bytes"));
        let (ini, w, h) = (i32_em(10) as usize, i32_em(18) as usize, i32_em(22));
        assert_eq!(bmp[28], 32);
        let linha = if h > 0 { h as usize - 1 - y } else { y };
        let i = ini + (linha * w + x) * 4;
        [bmp[i], bmp[i + 1], bmp[i + 2]]
    }

    fn recorte(x: f32, y: f32, largura: f32, altura: f32) -> Recorte {
        Recorte {
            x,
            y,
            largura,
            altura,
            largura_px: 64,
            altura_px: 64,
        }
    }

    #[test]
    fn mede_as_paginas_em_96_por_polegada() {
        let p = Documento::abrir(&pdf(3)).unwrap().paginas().unwrap();
        assert_eq!(p.len(), 3);
        assert!((p[0].largura - 200.0 * 96.0 / 72.0).abs() < 1.0);
        assert!((p[0].altura - 100.0 * 96.0 / 72.0).abs() < 1.0);
    }

    #[test]
    fn desenha_so_o_recorte_pedido() {
        let d = Documento::abrir(&pdf(1)).unwrap();
        let (w, h) = (200.0 * 96.0 / 72.0, 100.0 * 96.0 / 72.0);
        // quarto superior direito: papel; quarto inferior esquerdo: preto
        let papel = d
            .desenhar(0, recorte(w / 2.0, 0.0, w / 2.0, h / 2.0))
            .unwrap();
        let preto = d
            .desenhar(0, recorte(0.0, h / 2.0, w / 2.0, h / 2.0))
            .unwrap();
        assert_eq!(&papel[..2], b"BM");
        assert_eq!(pixel(&papel, 32, 32), [255; 3]);
        assert_eq!(pixel(&preto, 32, 32), [0; 3]);
    }

    #[test]
    fn blocos_em_paralelo_pelo_mesmo_documento() {
        let dir = tempfile::tempdir().unwrap();
        let caminho = dir.path().join("a.pdf");
        std::fs::write(&caminho, pdf(4)).unwrap();
        let (pdfs, id) = (Pdfs::default(), Uuid::new_v4());
        std::thread::scope(|s| {
            for i in 0..8u32 {
                let (pdfs, caminho) = (&pdfs, &caminho);
                s.spawn(move || {
                    let b = pdfs.bloco((id, 0), caminho, i % 4, recorte(0.0, 0.0, 50.0, 50.0));
                    assert_eq!(&b.unwrap()[..2], b"BM");
                });
            }
        });
        // o arquivo não fica preso: a pasta pode ir para a lixeira com o caderno aberto
        std::fs::rename(&caminho, dir.path().join("b.pdf")).unwrap();
        pdfs.esquecer(id).unwrap();
        assert!(
            pdfs.bloco((id, 0), &caminho, 0, recorte(0.0, 0.0, 9.0, 9.0))
                .is_err()
        );
    }

    #[test]
    fn arquivo_que_nao_e_pdf_tem_codigo_proprio() {
        assert!(matches!(
            Documento::abrir(b"nada disso"),
            Err(IpcError::PdfInvalid { .. })
        ));
    }

    #[test]
    fn recorte_absurdo_e_recusado() {
        for r in [
            recorte(f32::NAN, 0.0, 1.0, 1.0),
            recorte(0.0, 0.0, 0.0, 1.0),
            Recorte {
                largura_px: LADO_MAX + 1,
                ..recorte(0.0, 0.0, 1.0, 1.0)
            },
        ] {
            assert!(r.conferir().is_err());
        }
    }
}
