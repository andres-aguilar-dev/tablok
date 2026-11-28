use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::{Connection, ErrorCode, OptionalExtension, params};
use serde::Serialize;

use crate::error::AppResult;

/// Entries kept in the query history: older ones are deleted when a new one is added
pub const HISTORY_LIMIT: i64 = 100;

/// Schema upgrades, in order: entry `n` takes the file from `user_version` n to n + 1. Only append
/// new ones; never edit a released step.
const MIGRATIONS: &[&str] = &[
    // 1: query history
    "CREATE TABLE history (
        id INTEGER PRIMARY KEY,
        connection_id TEXT NOT NULL,
        database TEXT NOT NULL,
        sql TEXT NOT NULL,
        executed_at INTEGER NOT NULL,
        ok INTEGER NOT NULL
    );",
    // 2: saved queries, per connection
    "CREATE TABLE saved_queries (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        database TEXT NOT NULL,
        name TEXT NOT NULL,
        sql TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX saved_queries_connection ON saved_queries (connection_id);",
    // 3: diagram layouts, one per schema
    "CREATE TABLE diagrams (
        connection_id TEXT NOT NULL,
        database TEXT NOT NULL,
        schema TEXT NOT NULL,
        layout TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, database, schema)
    );",
];

/// The app's own SQLite file (`tablok.db`, next to `connections.json`): query history, saved
/// queries (`saved_queries.rs`) and diagram layouts (`diagrams.rs`). It never holds query results
/// or passwords.
pub struct AppDb {
    pub(crate) conn: Mutex<Connection>,
}

/// A query run from a tab. `executed_at` is in milliseconds since the Unix epoch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: i64,
    pub connection_id: String,
    pub database: String,
    pub sql: String,
    pub executed_at: i64,
    pub ok: bool,
}

impl AppDb {
    /// Opens (or creates) the file and brings its schema up to date. A corrupt file is renamed
    /// aside (`tablok.db.corrupt-<timestamp>`) and a new one started. If the file can't be used at
    /// all, the data lives in memory until the app quits, so the app still starts.
    pub fn load(path: PathBuf) -> Self {
        if let Some(dir) = path.parent()
            && let Err(error) = fs::create_dir_all(dir)
        {
            return Self {
                conn: Mutex::new(in_memory(&path, &error)),
            };
        }
        let conn = match open(&path) {
            Ok(conn) => conn,
            Err(error) if is_corrupt(&error) => {
                eprintln!(
                    "{} is not a valid database ({error}); starting a new one",
                    path.display()
                );
                match set_aside(&path) {
                    Ok(copy) => eprintln!("The old file was moved to {}", copy.display()),
                    Err(error) => eprintln!("Could not move {} aside: {error}", path.display()),
                }
                open(&path).unwrap_or_else(|error| in_memory(&path, &error))
            }
            Err(error) => in_memory(&path, &error),
        };
        Self { conn: Mutex::new(conn) }
    }

    /// Adds a run to the history (`now`: milliseconds since the epoch). Running the same SQL on the
    /// same connection and database as the newest entry only updates that entry's time and result.
    /// Entries beyond the newest `HISTORY_LIMIT` are deleted in the same transaction.
    pub fn record_history(&self, connection_id: &str, database: &str, sql: &str, ok: bool, now: i64) -> AppResult<()> {
        let sql = sql.trim();
        if sql.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let newest: Option<(i64, String, String, String)> = tx
            .query_row(
                "SELECT id, connection_id, database, sql FROM history ORDER BY id DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;
        match newest {
            Some((id, c, d, s)) if c == connection_id && d == database && s == sql => {
                tx.execute(
                    "UPDATE history SET executed_at = ?1, ok = ?2 WHERE id = ?3",
                    params![now, ok, id],
                )?;
            }
            _ => {
                tx.execute(
                    "INSERT INTO history (connection_id, database, sql, executed_at, ok) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![connection_id, database, sql, now, ok],
                )?;
            }
        }
        tx.execute(
            "DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?1)",
            [HISTORY_LIMIT],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// History, newest first. `search` keeps the entries whose SQL or database contains it
    /// (case-insensitive for ASCII letters).
    pub fn list_history(&self, search: Option<&str>) -> AppResult<Vec<HistoryEntry>> {
        let pattern = format!("%{}%", escape_like(search.unwrap_or("").trim()));
        let conn = self.conn.lock().unwrap();
        let mut statement = conn.prepare(
            "SELECT id, connection_id, database, sql, executed_at, ok FROM history
             WHERE sql LIKE ?1 ESCAPE '\\' OR database LIKE ?1 ESCAPE '\\'
             ORDER BY executed_at DESC, id DESC",
        )?;
        let entries = statement
            .query_map([pattern], |row| {
                Ok(HistoryEntry {
                    id: row.get(0)?,
                    connection_id: row.get(1)?,
                    database: row.get(2)?,
                    sql: row.get(3)?,
                    executed_at: row.get(4)?,
                    ok: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(entries)
    }

    pub fn clear_history(&self) -> AppResult<()> {
        self.conn.lock().unwrap().execute("DELETE FROM history", [])?;
        Ok(())
    }

    pub fn delete_history_entry(&self, id: i64) -> AppResult<()> {
        self.conn
            .lock()
            .unwrap()
            .execute("DELETE FROM history WHERE id = ?1", [id])?;
        Ok(())
    }
}

/// Milliseconds since the Unix epoch
pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let mut conn = Connection::open(path)?;
    // A garbage file opens fine: the first statement is what fails, so everything below counts
    conn.busy_timeout(Duration::from_secs(3))?;
    let _mode: String = conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get(0))?;
    let check: String = conn.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
    if check != "ok" {
        return Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
            Some(check),
        ));
    }
    migrate(&mut conn)?;
    Ok(conn)
}

/// Applies the migrations the file doesn't have yet, each in its own transaction. A file from a
/// newer version of the app (a higher `user_version`) is used as it is.
fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for (index, migration) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(migration)?;
        tx.pragma_update(None, "user_version", (index + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

/// The file isn't a database or is damaged (as opposed to, say, a folder without write access or
/// a file locked by another process, which are left alone)
fn is_corrupt(error: &rusqlite::Error) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
    )
}

/// Renames the file (and its `-wal` / `-shm` companions) to `<name>.corrupt-<timestamp>`
fn set_aside(path: &Path) -> std::io::Result<PathBuf> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
    let aside = PathBuf::from(format!("{}.corrupt-{stamp}", path.display()));
    fs::rename(path, &aside)?;
    for suffix in ["-wal", "-shm"] {
        let companion = PathBuf::from(format!("{}{suffix}", path.display()));
        if companion.exists() {
            let _ = fs::rename(&companion, format!("{}{suffix}", aside.display()));
        }
    }
    Ok(aside)
}

fn in_memory(path: &Path, error: &dyn std::fmt::Display) -> Connection {
    eprintln!("Could not open {} ({error}); history is kept in memory", path.display());
    let mut conn = Connection::open_in_memory().expect("in-memory SQLite database");
    migrate(&mut conn).expect("schema of the in-memory database");
    conn
}

/// `LIKE` pattern text matching `text` literally (with `ESCAPE '\'`)
fn escape_like(text: &str) -> String {
    text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::config::tests::temp_dir;

    pub(crate) fn temp_appdb(name: &str) -> (PathBuf, AppDb) {
        let dir = temp_dir(&format!("appdb-{name}"));
        let path = dir.join("tablok.db");
        let db = AppDb::load(path.clone());
        (dir, db)
    }

    fn sqls(db: &AppDb, search: Option<&str>) -> Vec<String> {
        db.list_history(search).unwrap().into_iter().map(|e| e.sql).collect()
    }

    #[test]
    fn creates_the_file_with_the_latest_schema() {
        let (dir, db) = temp_appdb("create");
        assert!(dir.join("tablok.db").exists());
        let conn = db.conn.lock().unwrap();
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0)).unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
        let mode: String = conn.pragma_query_value(None, "journal_mode", |row| row.get(0)).unwrap();
        assert_eq!(mode, "wal");
    }

    #[test]
    fn records_newest_first_and_survives_a_reload() {
        let (dir, db) = temp_appdb("record");
        db.record_history("pg", "app", "SELECT 1", true, 1_000).unwrap();
        db.record_history("pg", "app", "  SELECT 2;\n", false, 2_000).unwrap();
        let entries = db.list_history(None).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].sql, "SELECT 2;");
        assert!(!entries[0].ok);
        assert_eq!(entries[0].executed_at, 2_000);
        assert_eq!(
            (entries[1].connection_id.as_str(), entries[1].database.as_str()),
            ("pg", "app")
        );
        drop(db);
        assert_eq!(
            sqls(&AppDb::load(dir.join("tablok.db")), None),
            ["SELECT 2;", "SELECT 1"]
        );
    }

    #[test]
    fn skips_empty_sql() {
        let (_, db) = temp_appdb("empty");
        db.record_history("pg", "app", "  \n ", true, 1).unwrap();
        assert!(db.list_history(None).unwrap().is_empty());
    }

    #[test]
    fn keeps_only_the_newest_entries() {
        let (_, db) = temp_appdb("cap");
        for n in 0..(HISTORY_LIMIT + 20) {
            db.record_history("pg", "app", &format!("SELECT {n}"), true, n).unwrap();
        }
        let entries = sqls(&db, None);
        assert_eq!(entries.len(), HISTORY_LIMIT as usize);
        assert_eq!(entries[0], format!("SELECT {}", HISTORY_LIMIT + 19));
        assert_eq!(entries.last().unwrap(), "SELECT 20");
    }

    #[test]
    fn a_consecutive_duplicate_updates_the_newest_entry() {
        let (_, db) = temp_appdb("duplicate");
        db.record_history("pg", "app", "SELECT 1", true, 1_000).unwrap();
        db.record_history("pg", "app", "SELECT 1", false, 5_000).unwrap();
        let entries = db.list_history(None).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!((entries[0].executed_at, entries[0].ok), (5_000, false));

        // Same SQL elsewhere, or not consecutive: new entries
        db.record_history("pg", "other", "SELECT 1", true, 6_000).unwrap();
        db.record_history("stg", "other", "SELECT 1", true, 7_000).unwrap();
        db.record_history("pg", "app", "SELECT 1", true, 8_000).unwrap();
        assert_eq!(db.list_history(None).unwrap().len(), 4);
    }

    #[test]
    fn searches_sql_and_database_literally() {
        let (_, db) = temp_appdb("search");
        db.record_history("pg", "school", "SELECT * FROM users", true, 1)
            .unwrap();
        db.record_history("pg", "app", "select name from roles where name like 'a_%'", true, 2)
            .unwrap();
        db.record_history("pg", "app", "UPDATE users SET a = 1", true, 3)
            .unwrap();
        assert_eq!(
            sqls(&db, Some("USERS")),
            ["UPDATE users SET a = 1", "SELECT * FROM users"]
        );
        assert_eq!(sqls(&db, Some("school")), ["SELECT * FROM users"]);
        // `%` and `_` are plain characters, not wildcards
        assert_eq!(sqls(&db, Some("a_%")).len(), 1);
        assert!(sqls(&db, Some("%%")).is_empty());
        assert_eq!(sqls(&db, Some("  ")).len(), 3);
    }

    #[test]
    fn deletes_one_entry_or_all() {
        let (_, db) = temp_appdb("delete");
        db.record_history("pg", "app", "SELECT 1", true, 1).unwrap();
        db.record_history("pg", "app", "SELECT 2", true, 2).unwrap();
        let newest = db.list_history(None).unwrap()[0].id;
        db.delete_history_entry(newest).unwrap();
        assert_eq!(sqls(&db, None), ["SELECT 1"]);
        db.clear_history().unwrap();
        assert!(db.list_history(None).unwrap().is_empty());
    }

    #[test]
    fn a_corrupt_file_is_moved_aside_and_replaced() {
        let dir = temp_dir("appdb-corrupt");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tablok.db");
        fs::write(&path, b"this is not a database, just some text that is long enough").unwrap();

        let db = AppDb::load(path.clone());
        db.record_history("pg", "app", "SELECT 1", true, 1).unwrap();
        assert_eq!(sqls(&db, None), ["SELECT 1"]);

        let names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        let aside: Vec<&String> = names.iter().filter(|name| name.contains(".corrupt-")).collect();
        assert_eq!(aside.len(), 1, "{names:?}");
        assert!(
            fs::read(dir.join(aside[0]))
                .unwrap()
                .starts_with(b"this is not a database")
        );
    }

    #[test]
    fn upgrades_a_version_1_file_without_losing_its_history() {
        let dir = temp_dir("appdb-upgrade");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tablok.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
            conn.execute(
                "INSERT INTO history (connection_id, database, sql, executed_at, ok) VALUES ('pg', 'app', 'SELECT 1', 1, 1)",
                [],
            )
            .unwrap();
        }
        let db = AppDb::load(path);
        assert_eq!(sqls(&db, None), ["SELECT 1"]);
        // The tables of later versions were added
        assert!(db.list_saved_queries(None).unwrap().is_empty());
        assert!(db.get_diagram("pg", "app", "public").unwrap().is_none());
        let version: i64 = db
            .conn
            .lock()
            .unwrap()
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
    }
}
