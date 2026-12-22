//! Leitura sequencial de binário little-endian. `None` é "acabou antes da hora": nada aqui entra em
//! pânico com arquivo cortado ou malicioso.

pub struct Leitor<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Leitor<'a> {
    pub fn em(b: &'a [u8], p: usize) -> Self {
        Self { b, p }
    }

    pub fn posicao(&self) -> usize {
        self.p
    }

    pub fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let fim = self.p.checked_add(n)?;
        let s = self.b.get(self.p..fim)?;
        self.p = fim;
        Some(s)
    }

    fn fixo<const N: usize>(&mut self) -> Option<[u8; N]> {
        self.bytes(N)?.try_into().ok()
    }

    pub fn u8(&mut self) -> Option<u8> {
        self.fixo::<1>().map(|b| b[0])
    }

    pub fn u16(&mut self) -> Option<u16> {
        self.fixo().map(u16::from_le_bytes)
    }

    pub fn u32(&mut self) -> Option<u32> {
        self.fixo().map(u32::from_le_bytes)
    }

    /// Um `u32` que é tamanho ou posição.
    pub fn tamanho(&mut self) -> Option<usize> {
        self.u32().and_then(|v| usize::try_from(v).ok())
    }

    pub fn f32(&mut self) -> Option<f32> {
        self.fixo().map(f32::from_le_bytes)
    }

    pub fn f64(&mut self) -> Option<f64> {
        self.fixo().map(f64::from_le_bytes)
    }

    /// Texto UTF-16 com o número de unidades (`u16`) na frente.
    pub fn texto(&mut self) -> Option<String> {
        let n = usize::from(self.u16()?);
        let b = self.bytes(n * 2)?;
        let u: Vec<u16> = b
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .collect();
        Some(String::from_utf16_lossy(&u))
    }

    /// Bandeiras com o número de bytes (`u8`) na frente. O tamanho varia: 2 ou 4 no mesmo campo.
    pub fn bandeiras(&mut self) -> Option<u32> {
        let n = usize::from(self.u8()?);
        let b = self.bytes(n)?;
        Some(
            b.iter()
                .take(4)
                .enumerate()
                .fold(0, |v, (i, x)| v | u32::from(*x) << (8 * i)),
        )
    }
}
