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
        Self { path, connections: Mutex::new(connections) }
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
