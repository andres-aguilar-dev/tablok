use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use crate::error::{AppError, AppResult};
use crate::model::ConnectionConfig;

const KEYCHAIN_SERVICE: &str = "com.andres.tablok";

/// Connections saved in `connections.json` (without passwords: those go to the Keychain)
pub struct ConnectionStore {
    path: PathBuf,
    connections: Mutex<Vec<ConnectionConfig>>,
}

impl ConnectionStore {
    pub fn load(path: PathBuf) -> Self {
        let connections = fs::read_to_string(&path)
            .ok()
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default();
        Self {
            path,
            connections: Mutex::new(connections),
        }
    }

    pub fn list(&self) -> Vec<ConnectionConfig> {
        self.connections.lock().unwrap().clone()
    }

    pub fn get(&self, id: &str) -> AppResult<ConnectionConfig> {
        self.connections
            .lock()
            .unwrap()
            .iter()
            .find(|connection| connection.id == id)
            .cloned()
            .ok_or_else(|| AppError::msg("The connection no longer exists"))
    }

    pub fn upsert(&self, connection: ConnectionConfig) -> AppResult<()> {
        let mut connections = self.connections.lock().unwrap();
        match connections.iter_mut().find(|existing| existing.id == connection.id) {
            Some(existing) => *existing = connection,
            None => connections.push(connection),
        }
        self.persist(&connections)
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        let mut connections = self.connections.lock().unwrap();
        connections.retain(|connection| connection.id != id);
        self.persist(&connections)
    }

    fn persist(&self, connections: &[ConnectionConfig]) -> AppResult<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).map_err(|e| AppError::msg(e.to_string()))?;
        }
        let json = serde_json::to_string_pretty(connections)?;
        fs::write(&self.path, json).map_err(|e| AppError::msg(e.to_string()))
    }
}

/// Uses the macOS Keychain as the password store
pub fn init_keychain() {
    match apple_native_keyring_store::keychain::Store::new() {
        Ok(store) => keyring_core::set_default_store(store),
        Err(error) => eprintln!("Could not open the Keychain: {error}"),
    }
}

fn entry(connection_id: &str) -> AppResult<keyring_core::Entry> {
    Ok(keyring_core::Entry::new(KEYCHAIN_SERVICE, connection_id)?)
}

pub fn keychain_get(connection_id: &str) -> Option<String> {
    entry(connection_id).ok()?.get_password().ok()
}

pub fn keychain_set(connection_id: &str, password: &str) -> AppResult<()> {
    Ok(entry(connection_id)?.set_password(password)?)
}

pub fn keychain_delete(connection_id: &str) {
    if let Ok(entry) = entry(connection_id) {
        let _ = entry.delete_credential();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Engine, SslMode};

    /// Empty folder per test (the store creates it when saving)
    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tablok-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn connection(id: &str, name: &str) -> ConnectionConfig {
        ConnectionConfig {
            id: id.into(),
            name: name.into(),
            engine: Engine::Postgres,
            host: "localhost".into(),
            port: 5432,
            username: "postgres".into(),
            database: "app".into(),
            ssl_mode: SslMode::Require,
            encrypt: false,
            trust_cert: false,
            save_password: false,
        }
    }

    fn names(store: &ConnectionStore) -> Vec<String> {
        store.list().into_iter().map(|c| c.name).collect()
    }

    #[test]
    fn starts_empty_without_a_file() {
        let dir = temp_dir("missing");
        let store = ConnectionStore::load(dir.join("connections.json"));
        assert!(store.list().is_empty());
        assert!(!dir.exists());
    }

    #[test]
    fn persists_inserts_updates_and_removals() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("nested").join("connections.json");
        let store = ConnectionStore::load(path.clone());

        store.upsert(connection("a", "First")).unwrap();
        store.upsert(connection("b", "Second")).unwrap();
        store.upsert(connection("a", "Renamed")).unwrap();
        assert_eq!(names(&store), ["Renamed", "Second"]);

        let reloaded = ConnectionStore::load(path.clone());
        assert_eq!(names(&reloaded), ["Renamed", "Second"]);
        assert_eq!(reloaded.get("b").unwrap().ssl_mode, SslMode::Require);

        reloaded.remove("a").unwrap();
        reloaded.remove("does-not-exist").unwrap();
        assert_eq!(names(&ConnectionStore::load(path)), ["Second"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn get_fails_for_unknown_ids() {
        let store = ConnectionStore::load(temp_dir("unknown").join("connections.json"));
        let error = store.get("nope").unwrap_err();
        assert_eq!(error.to_string(), "The connection no longer exists");
    }
}
