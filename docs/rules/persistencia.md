# Persistência (`crates/core`)

A promessa de um app que guarda dados do usuário é **nunca perder o que ele fez**. Por isso:

- Toda gravação passa por `write_atomic(path, bytes)` (escreve em temporário na mesma pasta e renomeia). Nunca grave direto sobre o destino: um crash no meio o corromperia. A troca insiste por até 0,6 s quando o Windows a recusa, porque antivírus e indexador seguram o arquivo por instantes. Única exceção: o diário `tinta`, só com acréscimos e CRC por registro (`docs/architecture/tinta.md`).
- Sessão ilegível ou corrompida não impede o app de abrir: `Store::load_session` renomeia o arquivo para `*.corrupt` (nunca apaga) e devolve sessão vazia.
- **Versão do formato**: `Session.version` é gravada sempre. Mudou o formato, suba `CURRENT_VERSION` e acrescente a migração em `migrate.rs` (`migrate_session` lê o `Value` cru, aplica os degraus em ordem e só então desserializa). Migração tem teste com um JSON da versão anterior.
- Versão **mais nova** que a conhecida (arquivo gravado por um app mais novo): não migre nem sobrescreva às cegas; trate como somente leitura ou avise. O app em execução registra a versão com `note_running_version`, e `previous_version` diz qual rodou antes.
- Campos que o usuário escolhe (enum gravado em arquivo) toleram valor desconhecido com `#[serde(other)]`: uma versão mais nova pode gravar uma variante que esta não conhece, e isso não pode invalidar a sessão inteira. Decida por campo qual é o comportamento seguro do desconhecido (quase sempre o mais restritivo, como somente leitura).
- Dado que identifica codificação ou formato bruto de arquivo do usuário fica **estrito** de propósito: chutar gravaria bytes errados.
- Arquivo do usuário (fora da pasta de dados do app) nunca é sobrescrito sem confirmação quando mudou por fora desde a última leitura.
- Pasta de dados: `Store::open_default()` (variável `<SIGLA>_DATA_DIR` sobrepõe, para teste e uso portátil). Teste usa `Store::open(tempdir)`.
- Erro de disco sempre com o caminho (`.at(path)`).

Mudança aqui exige teste em `cargo test -p fullpen-core`: caso feliz, arquivo corrompido, versão antiga a migrar e versão desconhecida.
