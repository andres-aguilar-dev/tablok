use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::error::{AppError, AppResult};
use crate::model::ConnectionConfig;

/// Service name of the saved passwords in the system credential store
const CREDENTIAL_SERVICE: &str = "com.andres.tablok";
/// Name of the system credential store, for messages
#[cfg(target_os = "macos")]
pub const PASSWORD_STORE: &str = "Keychain";
#[cfg(windows)]
pub const PASSWORD_STORE: &str = "Credential Manager";
#[cfg(not(any(target_os = "macos", windows)))]
pub const PASSWORD_STORE: &str = "Password store";
/// Routine backups kept in `backups/` (backups with a suffix, like `-unreadable`, are never pruned)
const MAX_BACKUPS: usize = 50;
/// Length of `connections-YYYYMMDD-HHMMSS.mmm.json`
const ROUTINE_NAME_LEN: usize = "connections-".len() + "YYYYMMDD-HHMMSS.mmm".len() + ".json".len();

/// Connections saved in `connections.json` (without passwords: those go to the system credential store,
/// the Keychain on macOS and the Credential Manager on Windows).
/// Before every change the previous file is copied to `backups/connections-<timestamp>.json`.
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
                    match backup(&path, "-unreadable") {
                        Ok(Some(copy)) => eprintln!(
                            "Some saved connections could not be read; the original file was backed up to {}",
                            copy.display()
                        ),
                        Ok(None) => {}
                        Err(error) => eprintln!("Could not back up {}: {error}", path.display()),
                    }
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
        if let Err(error) = backup(&self.path, "") {
            eprintln!("Could not back up {}: {error}", self.path.display());
        }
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

fn backups_dir(path: &Path) -> PathBuf {
    path.parent().unwrap_or(Path::new(".")).join("backups")
}

/// Copies the connections file (if it exists) to `backups/connections-<timestamp><suffix>.json`
/// and prunes the oldest routine backups. Returns the path of the copy.
fn backup(path: &Path, suffix: &str) -> std::io::Result<Option<PathBuf>> {
    if !path.exists() {
        return Ok(None);
    }
    let dir = backups_dir(path);
    fs::create_dir_all(&dir)?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
    let copy = dir.join(format!("connections-{stamp}{suffix}.json"));
    fs::copy(path, &copy)?;

    let mut routine: Vec<PathBuf> = fs::read_dir(&dir)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| {
            let name = p.file_name().unwrap_or_default().to_string_lossy();
            // Only `connections-YYYYMMDD-HHMMSS.mmm.json`: backups with a suffix are kept forever
            name.starts_with("connections-") && name.ends_with(".json") && name.len() == ROUTINE_NAME_LEN
        })
        .collect();
    // Timestamps sort chronologically by name
    routine.sort();
    let excess = routine.len().saturating_sub(MAX_BACKUPS);
    for old in &routine[..excess] {
        let _ = fs::remove_file(old);
    }
    Ok(Some(copy))
}

/// Uses the system credential store for saved passwords: the Keychain on macOS, the Credential
/// Manager on Windows. Elsewhere there is none, and saving a password fails with a message.
pub fn init_password_store() {
    #[cfg(target_os = "macos")]
    let store = apple_native_keyring_store::keychain::Store::new();
    #[cfg(windows)]
    let store = windows_native_keyring_store::Store::new();
    #[cfg(any(target_os = "macos", windows))]
    match store {
        Ok(store) => keyring_core::set_default_store(store),
        Err(error) => eprintln!("Could not open the {PASSWORD_STORE}: {error}"),
    }
}

fn entry(connection_id: &str) -> AppResult<keyring_core::Entry> {
    Ok(keyring_core::Entry::new(CREDENTIAL_SERVICE, connection_id)?)
}

pub fn saved_password(connection_id: &str) -> Option<String> {
    entry(connection_id).ok()?.get_password().ok()
}

pub fn save_password(connection_id: &str, password: &str) -> AppResult<()> {
    Ok(entry(connection_id)?.set_password(password)?)
}

pub fn delete_saved_password(connection_id: &str) {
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

    /// Files in `backups/`, oldest first
    fn backup_files(dir: &Path) -> Vec<PathBuf> {
        let mut files: Vec<PathBuf> = fs::read_dir(dir.join("backups"))
            .map(|entries| entries.filter_map(|e| e.ok().map(|e| e.path())).collect())
            .unwrap_or_default();
        files.sort();
        files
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
        let backups = backup_files(&dir);
        assert_eq!(backups.len(), 1);
        assert!(backups[0].to_string_lossy().ends_with("-unreadable.json"));
        assert_eq!(fs::read_to_string(&backups[0]).unwrap(), json);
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
        let backed_up = backup_files(&dir).iter().any(|p| {
            p.to_string_lossy().ends_with("-unreadable.json") && fs::read_to_string(p).unwrap() == "{ not json"
        });
        assert!(backed_up);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backs_up_the_previous_file_before_every_change() {
        let dir = temp_dir("backups");
        let path = dir.join("connections.json");
        let store = ConnectionStore::load(path.clone());

        // The first save has nothing to back up yet
        store.upsert(connection("a", "First")).unwrap();
        assert!(backup_files(&dir).is_empty());
        let after_first = fs::read_to_string(&path).unwrap();

        store.upsert(connection("a", "Renamed")).unwrap();
        store.remove("a").unwrap();
        let backups = backup_files(&dir);
        assert_eq!(backups.len(), 2);
        assert_eq!(fs::read_to_string(&backups[0]).unwrap(), after_first);
        assert!(fs::read_to_string(&backups[1]).unwrap().contains("Renamed"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prunes_old_routine_backups_but_keeps_unreadable_ones() {
        let dir = temp_dir("prune");
        let backups = dir.join("backups");
        fs::create_dir_all(&backups).unwrap();
        fs::write(backups.join("connections-00000000-000000.000-unreadable.json"), "x").unwrap();
        for i in 0..MAX_BACKUPS {
            fs::write(backups.join(format!("connections-00000000-{i:06}.000.json")), "[]").unwrap();
        }
        let path = dir.join("connections.json");
        fs::write(&path, "[]").unwrap();

        ConnectionStore::load(path).upsert(connection("a", "A")).unwrap();
        let files = backup_files(&dir);
        assert_eq!(files.len(), MAX_BACKUPS + 1);
        assert!(files.iter().any(|p| p.to_string_lossy().ends_with("-unreadable.json")));
        assert!(
            !files
                .iter()
                .any(|p| p.to_string_lossy().ends_with("00000000-000000.000.json"))
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
