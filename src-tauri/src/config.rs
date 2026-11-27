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
/// Routine backups kept in `backups/` per file (backups with a suffix, like `-unreadable`, are never pruned)
pub(crate) const MAX_BACKUPS: usize = 50;
/// Length of the timestamp in backup names: `YYYYMMDD-HHMMSS.mmm`
const STAMP_LEN: usize = "YYYYMMDD-HHMMSS.mmm".len();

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

    /// Creates or updates a connection. An existing connection keeps its folder and position (those
    /// only change with `move_to`); a new one goes last in its folder (or the root).
    pub fn upsert(&self, mut connection: ConnectionConfig) -> AppResult<ConnectionConfig> {
        let mut connections = self.connections.lock().unwrap();
        match connections.iter_mut().find(|existing| existing.id == connection.id) {
            Some(existing) => {
                connection.folder_id = existing.folder_id.clone();
                connection.order = existing.order;
                *existing = connection.clone();
            }
            None => {
                connection.order = next_order(&connections, connection.folder_id.as_deref());
                connections.push(connection.clone());
            }
        }
        self.persist(&connections)?;
        Ok(connection)
    }

    /// Moves a connection into a folder (`None`: the root) at `index` among the connections already
    /// there, renumbering that level. Returns every connection.
    pub fn move_to(&self, id: &str, folder_id: Option<String>, index: usize) -> AppResult<Vec<ConnectionConfig>> {
        let mut connections = self.connections.lock().unwrap();
        let moving = connections
            .iter()
            .position(|connection| connection.id == id)
            .ok_or_else(|| AppError::msg("The connection no longer exists"))?;
        let mut level: Vec<usize> = (0..connections.len())
            .filter(|&i| i != moving && connections[i].folder_id == folder_id)
            .collect();
        level.sort_by_key(|&i| (connections[i].order, i));
        level.insert(index.min(level.len()), moving);
        let previous = std::mem::replace(&mut connections[moving].folder_id, folder_id);
        for (order, &i) in level.iter().enumerate() {
            connections[i].order = order as i64;
        }
        // Close the gap it left
        if previous != connections[moving].folder_id {
            let mut left: Vec<usize> = (0..connections.len())
                .filter(|&i| connections[i].folder_id == previous)
                .collect();
            left.sort_by_key(|&i| (connections[i].order, i));
            for (order, &i) in left.iter().enumerate() {
                connections[i].order = order as i64;
            }
        }
        self.persist(&connections)?;
        Ok(connections.clone())
    }

    /// The folders were deleted: their connections go back to the root, after the ones already there
    pub fn clear_folders(&self, folder_ids: &[String]) -> AppResult<()> {
        let mut connections = self.connections.lock().unwrap();
        let mut moved: Vec<usize> = (0..connections.len())
            .filter(|&i| {
                connections[i]
                    .folder_id
                    .as_ref()
                    .is_some_and(|id| folder_ids.contains(id))
            })
            .collect();
        if moved.is_empty() {
            return Ok(());
        }
        moved.sort_by_key(|&i| (connections[i].order, i));
        let first = next_order(&connections, None);
        for (n, &i) in moved.iter().enumerate() {
            connections[i].folder_id = None;
            connections[i].order = first + n as i64;
        }
        self.persist(&connections)
    }

    /// The tags were deleted: connections that used them are left without a tag
    pub fn clear_tags(&self, tag_ids: &[String]) -> AppResult<()> {
        let mut connections = self.connections.lock().unwrap();
        let mut changed = false;
        for connection in connections.iter_mut() {
            if connection.tag_id.as_ref().is_some_and(|id| tag_ids.contains(id)) {
                connection.tag_id = None;
                changed = true;
            }
        }
        if changed { self.persist(&connections) } else { Ok(()) }
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        let mut connections = self.connections.lock().unwrap();
        connections.retain(|connection| connection.id != id);
        self.persist(&connections)
    }

    fn persist(&self, connections: &[ConnectionConfig]) -> AppResult<()> {
        write_json(&self.path, &serde_json::to_string_pretty(connections)?, true)
    }
}

/// Position after the last connection of a folder (or the root)
fn next_order(connections: &[ConnectionConfig], folder_id: Option<&str>) -> i64 {
    connections
        .iter()
        .filter(|connection| connection.folder_id.as_deref() == folder_id)
        .map(|connection| connection.order + 1)
        .max()
        .unwrap_or(0)
}

/// Writes a JSON file, backing up the previous version first when `backup_first` is set. Writes to
/// a temporary file and renames it, so a crash mid-write can't leave a truncated file.
pub(crate) fn write_json(path: &Path, json: &str, backup_first: bool) -> AppResult<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| AppError::msg(e.to_string()))?;
    }
    if backup_first && let Err(error) = backup(path, "") {
        eprintln!("Could not back up {}: {error}", path.display());
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| AppError::msg(e.to_string()))?;
    fs::rename(&tmp, path).map_err(|e| AppError::msg(e.to_string()))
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

/// Copies a saved file (if it exists) to `backups/<name>-<timestamp><suffix>.json` (e.g.
/// `connections-…` or `library-…`) and prunes the oldest routine backups of that file. Returns the
/// path of the copy.
pub(crate) fn backup(path: &Path, suffix: &str) -> std::io::Result<Option<PathBuf>> {
    if !path.exists() {
        return Ok(None);
    }
    let dir = backups_dir(path);
    fs::create_dir_all(&dir)?;
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let prefix = format!("{stem}-");
    // Two changes within the same millisecond would get the same name: wait for the next one
    let copy = loop {
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
        let copy = dir.join(format!("{prefix}{stamp}{suffix}.json"));
        if !copy.exists() {
            break copy;
        }
        std::thread::sleep(std::time::Duration::from_millis(1));
    };
    fs::copy(path, &copy)?;
    // `<name>-YYYYMMDD-HHMMSS.mmm.json`
    let routine_len = prefix.len() + STAMP_LEN + ".json".len();

    let mut routine: Vec<PathBuf> = fs::read_dir(&dir)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| {
            let name = p.file_name().unwrap_or_default().to_string_lossy();
            // Only `<name>-YYYYMMDD-HHMMSS.mmm.json`: backups with a suffix are kept forever
            name.starts_with(&prefix) && name.ends_with(".json") && name.len() == routine_len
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
pub(crate) mod tests {
    use super::*;
    use crate::model::{Engine, SslMode};

    /// Empty folder per test (the store creates it when saving)
    pub(crate) fn temp_dir(name: &str) -> PathBuf {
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
            path: String::new(),
            read_only: false,
            ssl_mode: SslMode::Require,
            ssl_root_cert: String::new(),
            encrypt: false,
            trust_cert: false,
            save_password: false,
            folder_id: None,
            tag_id: None,
            order: 0,
        }
    }

    /// Files in `backups/`, oldest first
    pub(crate) fn backup_files(dir: &Path) -> Vec<PathBuf> {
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

    /// `(name, folder, order)` of every connection, in file order
    fn layout(store: &ConnectionStore) -> Vec<(String, Option<String>, i64)> {
        store
            .list()
            .into_iter()
            .map(|c| (c.name, c.folder_id, c.order))
            .collect()
    }

    fn row(name: &str, folder: Option<&str>, order: i64) -> (String, Option<String>, i64) {
        (name.into(), folder.map(str::to_string), order)
    }

    #[test]
    fn new_connections_go_last_and_edits_keep_their_place() {
        let dir = temp_dir("upsert-order");
        let store = ConnectionStore::load(dir.join("connections.json"));
        store.upsert(connection("a", "A")).unwrap();
        store.upsert(connection("b", "B")).unwrap();
        let mut in_folder = connection("c", "C");
        in_folder.folder_id = Some("f".into());
        assert_eq!(store.upsert(in_folder).unwrap().order, 0);
        assert_eq!(
            layout(&store),
            [row("A", None, 0), row("B", None, 1), row("C", Some("f"), 0)]
        );

        // A stale copy (e.g. from the connection dialog) can't undo a move
        store.move_to("a", Some("f".into()), 0).unwrap();
        let mut stale = connection("a", "A2");
        stale.tag_id = Some("production".into());
        let saved = store.upsert(stale).unwrap();
        assert_eq!((saved.folder_id.as_deref(), saved.order), (Some("f"), 0));
        assert_eq!(store.get("a").unwrap().tag_id.as_deref(), Some("production"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn moves_connections_between_levels_and_renumbers() {
        let dir = temp_dir("move");
        let path = dir.join("connections.json");
        let store = ConnectionStore::load(path.clone());
        for (id, name) in [("a", "A"), ("b", "B"), ("c", "C"), ("d", "D")] {
            store.upsert(connection(id, name)).unwrap();
        }
        // Reorder within the root: D first
        store.move_to("d", None, 0).unwrap();
        assert_eq!(
            layout(&store),
            [
                row("A", None, 1),
                row("B", None, 2),
                row("C", None, 3),
                row("D", None, 0)
            ]
        );
        // Into a folder (an index past the end appends), then a second one before it
        store.move_to("b", Some("f".into()), 99).unwrap();
        store.move_to("a", Some("f".into()), 0).unwrap();
        // Back to the root, between D and C
        store.move_to("a", None, 1).unwrap();
        let expected = [
            row("A", None, 1),
            row("B", Some("f"), 0),
            row("C", None, 2),
            row("D", None, 0),
        ];
        assert_eq!(layout(&store), expected);
        assert_eq!(layout(&ConnectionStore::load(path)), expected);
        assert!(store.move_to("nope", None, 0).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deleted_folders_and_tags_are_cleared_from_connections() {
        let dir = temp_dir("clear");
        let store = ConnectionStore::load(dir.join("connections.json"));
        for (id, name, folder, tag) in [
            ("a", "A", None, Some("production")),
            ("b", "B", Some("f"), Some("local")),
            ("c", "C", Some("f"), None),
            ("d", "D", Some("g"), Some("production")),
        ] {
            let mut c = connection(id, name);
            c.folder_id = folder.map(str::to_string);
            c.tag_id = tag.map(str::to_string);
            store.upsert(c).unwrap();
        }
        store.clear_folders(&["f".into()]).unwrap();
        assert_eq!(
            layout(&store),
            [
                row("A", None, 0),
                row("B", None, 1),
                row("C", None, 2),
                row("D", Some("g"), 0)
            ]
        );
        store.clear_tags(&["production".into()]).unwrap();
        let tags: Vec<Option<String>> = store.list().into_iter().map(|c| c.tag_id).collect();
        assert_eq!(tags, [None, Some("local".into()), None, None]);

        // Nothing to change: no write, so no backup either
        let before = backup_files(&dir).len();
        store.clear_folders(&["unknown".into()]).unwrap();
        store.clear_tags(&["unknown".into()]).unwrap();
        assert_eq!(backup_files(&dir).len(), before);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn loads_files_from_before_folders_and_tags() {
        let dir = temp_dir("compat");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("connections.json");
        let old = r#"[{ "id": "a", "name": "Old", "engine": "postgres", "host": "db", "port": 5432,
            "username": "u", "database": "d", "sslMode": "require", "savePassword": true }]"#;
        fs::write(&path, old).unwrap();
        let store = ConnectionStore::load(path.clone());
        assert_eq!(layout(&store), [row("Old", None, 0)]);
        assert!(backup_files(&dir).is_empty());
        // Saved again without the new keys while they are empty
        store.upsert(store.get("a").unwrap()).unwrap();
        let saved = fs::read_to_string(&path).unwrap();
        assert!(!saved.contains("folderId") && !saved.contains("tagId") && !saved.contains("order"));
        let _ = fs::remove_dir_all(&dir);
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
