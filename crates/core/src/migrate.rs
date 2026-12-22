// Migração da sessão por `version`. O arquivo é lido como `serde_json::Value`,
// passa pelos passos de `STEPS` até chegar a `CURRENT_VERSION` e só então vira
// `Session`. Assim uma sessão antiga nunca é descartada por causa de um campo
// que mudou de forma.
//
// Para mudar o formato: some 1 a `CURRENT_VERSION` (model.rs) e acrescente UMA
// função ao fim de `STEPS` que leva a versão N-1 para N. O teste
// `steps_cover_every_version` falha se uma das duas coisas ficar para trás.

use crate::error::{Error, Result};
use crate::model::{CURRENT_VERSION, Session};
use serde_json::Value;

type Step = fn(Value) -> Result<Value>;

/// `STEPS[n]` leva a versão `n` para `n + 1`.
const STEPS: &[Step] = &[v0_to_v1];

/// Arquivos anteriores ao campo `version` contam como versão 0; o passo só
/// carimba a versão (o formato de dados era o mesmo).
fn v0_to_v1(raw: Value) -> Result<Value> {
    Ok(raw)
}

fn version_of(raw: &Value) -> u32 {
    raw.get("version")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(0)
}

/// Converte o JSON lido do disco em `Session` atual.
///
/// Erro (`Invalid`) quando a versão é mais nova que a deste app: gravar por
/// cima apagaria campos que esta versão não conhece. Quem chama (o `Store`)
/// preserva o arquivo como `.corrupt` em vez de sobrescrevê-lo.
pub fn migrate_session(mut raw: Value) -> Result<Session> {
    let from = version_of(&raw);
    if from > CURRENT_VERSION {
        return Err(Error::Invalid(format!(
            "sessão da versão {from}, mais nova que a {CURRENT_VERSION} deste app"
        )));
    }
    for step in &STEPS[from as usize..] {
        raw = step(raw)?;
    }
    let obj = raw
        .as_object_mut()
        .ok_or_else(|| Error::Invalid("a sessão não é um objeto JSON".into()))?;
    obj.insert("version".into(), Value::from(CURRENT_VERSION));
    Ok(serde_json::from_value(raw)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn steps_cover_every_version() {
        assert_eq!(STEPS.len(), CURRENT_VERSION as usize);
    }

    #[test]
    fn current_version_passes_through() {
        let s = migrate_session(json!({ "version": CURRENT_VERSION })).unwrap();
        assert_eq!(s, Session::empty());
    }

    #[test]
    fn file_without_version_is_stamped_with_the_current_one() {
        let s = migrate_session(json!({})).unwrap();
        assert_eq!(s.version, CURRENT_VERSION);
    }

    #[test]
    fn newer_version_is_refused() {
        let err = migrate_session(json!({ "version": CURRENT_VERSION + 1 })).unwrap_err();
        assert!(matches!(err, Error::Invalid(_)));
    }

    #[test]
    fn non_object_is_refused() {
        assert!(migrate_session(json!([1, 2])).is_err());
    }
}
