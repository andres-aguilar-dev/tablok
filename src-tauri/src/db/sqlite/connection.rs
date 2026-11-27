use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

use crate::error::{AppError, AppResult};
use crate::model::ConnectionConfig;

/// Opens the file, which must already exist (it is never created). Plain paths only, no `file:`
/// URIs, so Windows paths with backslashes work as-is.
pub(super) fn open(config: &ConnectionConfig) -> AppResult<Connection> {
    let path = config.path.trim();
    if path.is_empty() {
        return Err(AppError::msg("Choose a database file"));
    }
    let file = Path::new(path);
    if !file.is_file() {
        return Err(AppError::msg(if file.exists() {
            format!("Not a file: {path}")
        } else {
            format!("File not found: {path}")
        }));
    }

    let access = if config.read_only {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    };
    let conn = Connection::open_with_flags(file, access | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    // Another process (or another tab) writing: wait for its lock instead of failing at once
    conn.busy_timeout(Duration::from_secs(5))?;
    // SQLite reads the file lazily: read the schema now so a file that isn't a database fails here
    conn.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()))?;
    // Enforce the declared foreign keys (off by default in SQLite), like DB Browser for SQLite.
    // Don't let views and triggers stored in the file call functions with side effects.
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF;")?;
    if config.read_only {
        // Also rejects writes to temporary tables and attached databases
        conn.execute_batch("PRAGMA query_only = ON;")?;
    }
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{config, temp_db};
    use super::*;

    #[test]
    fn fails_clearly_without_a_database_file() {
        let path = temp_db("open", "CREATE TABLE t (a);");
        let dir = path.parent().unwrap().to_path_buf();

        let missing = dir.join("missing.db");
        let error = open(&config(&missing, false)).unwrap_err().to_string();
        assert_eq!(error, format!("File not found: {}", missing.display()));
        // Never created
        assert!(!missing.exists());
        assert_eq!(
            open(&config(&dir, false)).unwrap_err().to_string(),
            format!("Not a file: {}", dir.display())
        );
        assert_eq!(
            open(&config(Path::new("  "), false)).unwrap_err().to_string(),
            "Choose a database file"
        );

        let not_a_database = dir.join("notes.txt");
        std::fs::write(&not_a_database, "just some text, not a database\n".repeat(100)).unwrap();
        let error = open(&config(&not_a_database, false)).unwrap_err();
        assert!(
            matches!(error, AppError::Connection(ref m) if m.contains("not a database")),
            "{error}"
        );

        let conn = open(&config(&path, false)).unwrap();
        let foreign_keys: i64 = conn.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).unwrap();
        assert_eq!(foreign_keys, 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn read_only_connections_reject_every_write() {
        let path = temp_db("read-only", "CREATE TABLE t (a); INSERT INTO t VALUES (1);");
        let conn = open(&config(&path, true)).unwrap();
        assert_eq!(
            conn.query_row("SELECT a FROM t", [], |r| r.get::<_, i64>(0)).unwrap(),
            1
        );
        for sql in [
            "INSERT INTO t VALUES (2)",
            "UPDATE t SET a = 3",
            "DELETE FROM t",
            "CREATE TABLE u (b)",
            "CREATE TEMP TABLE scratch (c)",
        ] {
            let error = conn.execute_batch(sql).unwrap_err();
            assert!(error.to_string().contains("readonly"), "{sql}: {error}");
        }
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
