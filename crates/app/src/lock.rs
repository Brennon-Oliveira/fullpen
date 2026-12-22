// Único jeito de travar um `Mutex` no app. `Mutex::lock()` falha quando outra
// thread entrou em pânico segurando a trava (envenenamento); em vez de
// `unwrap()` (que derrubaria o comando inteiro com pânico) devolve `IpcError`,
// e o comando segue com `?`.

use crate::error::{IpcError, IpcResult};
use std::sync::{Mutex, MutexGuard};

pub fn lock<T>(m: &Mutex<T>) -> IpcResult<MutexGuard<'_, T>> {
    m.lock().map_err(|_| IpcError::lock_poisoned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn locks_a_healthy_mutex() {
        let m = Mutex::new(1);
        *lock(&m).unwrap() += 1;
        assert_eq!(*lock(&m).unwrap(), 2);
    }

    #[test]
    fn poisoned_mutex_becomes_ipc_error() {
        let m = Arc::new(Mutex::new(0));
        let m2 = Arc::clone(&m);
        let _ = std::thread::spawn(move || {
            let _guard = m2.lock().unwrap();
            panic!("envenena a trava de propósito");
        })
        .join();
        assert_eq!(lock(&m).unwrap_err(), IpcError::LockPoisoned);
    }
}
