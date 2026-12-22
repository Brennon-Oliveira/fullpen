// Notas de versão embutidas no executável (`include_str!`, resolvido em tempo de compilação,
// relativo a ESTE arquivo: `crates/app/src/` -> `crates/app/`). Modelo do projeto: é aqui que se
// registra cada idioma das notas.
//
// Dois arquivos por idioma, em `crates/app/`:
//   release-notes.md   a nota da versão que está sendo lançada (substituída a cada versão)
//   CHANGELOG.md       o histórico completo (a versão nova entra no topo)
// Com a tradução ligada, cada idioma adicional ganha `release-notes.<idioma>.md` e
// `CHANGELOG.<idioma>.md` (ex.: `release-notes.en.md`) e uma linha em `EMBEDDED`.

pub struct Embedded {
    /// Código do idioma, como a interface o usa (`pt-BR`, `en`...).
    pub lang: &'static str,
    pub release_notes: &'static str,
    pub changelog: &'static str,
}

/// Idioma usado quando o pedido não existe aqui. Tem de estar em `EMBEDDED`.
pub const FALLBACK_LANG: &str = "pt-BR";

pub static EMBEDDED: &[Embedded] = &[Embedded {
    lang: "pt-BR",
    release_notes: include_str!("../release-notes.md"),
    changelog: include_str!("../CHANGELOG.md"),
}];

#[cfg(test)]
mod tests {
    use super::*;
    use app_core::changelog::{parse, parse_version};

    #[test]
    fn fallback_language_is_registered() {
        assert!(EMBEDDED.iter().any(|e| e.lang == FALLBACK_LANG));
    }

    #[test]
    fn shipped_changelogs_are_well_formed() {
        for e in EMBEDDED {
            let entries = parse(e.changelog);
            assert!(
                !entries.is_empty(),
                "{}: CHANGELOG sem nenhuma versão",
                e.lang
            );
            assert!(
                entries.iter().all(|x| !x.body.is_empty()),
                "{}: versão sem notas",
                e.lang
            );
            let versions: Vec<_> = entries
                .iter()
                .map(|x| parse_version(&x.version).expect("versão x.y.z"))
                .collect();
            assert!(
                versions.windows(2).all(|w| w[0] > w[1]),
                "{}: da mais nova para a mais antiga, sem repetir",
                e.lang
            );
            assert!(
                !e.release_notes.trim().is_empty(),
                "{}: release-notes vazio",
                e.lang
            );
        }
    }

    #[test]
    fn newest_changelog_version_matches_the_app_version() {
        // A versão do app (`[workspace.package].version`) é a do topo do histórico: a skill de
        // versão mantém os dois juntos. Falhar aqui = esqueceram o CHANGELOG ao subir a versão.
        for e in EMBEDDED {
            let top = &parse(e.changelog)[0];
            assert_eq!(top.version, env!("CARGO_PKG_VERSION"), "{}", e.lang);
        }
    }
}
