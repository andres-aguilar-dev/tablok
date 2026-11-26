use std::fs;
use std::path::{Path, PathBuf};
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
    /// Loads the saved connections. Entries that can't be read are skipped, and in that case the
    /// original file is backed up first so the next save doesn't silently destroy them.
    pub fn load(path: PathBuf) -> Self {
        let connections = match fs::read_to_string(&path) {
            Ok(json) => {
                let (connections, complete) = parse_connections(&json);
                if !complete {
                    backup_unreadable(&path);
                }
                connections
            }
            Err(_) => Vec::new(),
        };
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
        // Write to a temporary file and rename it, so a crash mid-write can't leave a truncated file
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, json).map_err(|e| AppError::msg(e.to_string()))?;
        fs::rename(&tmp, &self.path).map_err(|e| AppError::msg(e.to_string()))
    }
}

/// Parses the connections file entry by entry. Returns the readable connections and whether
/// every entry could be read.
fn parse_connections(json: &str) -> (Vec<ConnectionConfig>, bool) {
    let Ok(entries) = serde_json::from_str::<Vec<serde_json::Value>>(json) else {
        return (Vec::new(), false);
    };
    let total = entries.len();
    let connections: Vec<ConnectionConfig> = entries
        .into_iter()
        .filter_map(|entry| serde_json::from_value(entry).ok())
        .collect();
    let complete = connections.len() == total;
    (connections, complete)
}

/// Copies an unreadable connections file next to it (`connections.<timestamp>.bak.json`)
fn backup_unreadable(path: &Path) {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let backup = path.with_extension(format!("{stamp}.bak.json"));
    match fs::copy(path, &backup) {
        Ok(_) => eprintln!(
            "Some saved connections could not be read; the original file was backed up to {}",
            backup.display()
        ),
        Err(error) => eprintln!("Could not back up {}: {error}", path.display()),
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

    #[test]
    fn keeps_readable_entries_and_backs_up_a_partly_invalid_file() {
        let dir = temp_dir("partly-invalid");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("connections.json");
        let mut good = serde_json::to_value(connection("1", "Good")).unwrap();
        good["port"] = serde_json::json!(5433);
        let json = serde_json::json!([good, { "id": "2", "engine": "oracle" }]).to_string();
        fs::write(&path, &json).unwrap();

        let store = ConnectionStore::load(path.clone());
        assert_eq!(names(&store), vec!["Good"]);
        let backups: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".bak.json"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(backups[0].path()).unwrap(), json);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backs_up_a_corrupt_file_instead_of_overwriting_it() {
        let dir = temp_dir("corrupt");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("connections.json");
        fs::write(&path, "{ not json").unwrap();

        let store = ConnectionStore::load(path.clone());
        assert!(store.list().is_empty());
        store.upsert(connection("1", "New")).unwrap();
        let backed_up = fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).any(|e| {
            e.file_name().to_string_lossy().ends_with(".bak.json")
                && fs::read_to_string(e.path()).unwrap() == "{ not json"
        });
        assert!(backed_up);
        let _ = fs::remove_dir_all(&dir);
    }
}
