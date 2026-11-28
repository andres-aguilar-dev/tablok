//! SQLite: a local database file opened with `rusqlite` (SQLite bundled into the app).
//!
//! rusqlite is blocking, so every call runs on Tokio's blocking pool (`spawn_blocking`) and the
//! async runtime never waits on disk or a long query. The connection lives behind a mutex only to
//! move it into those closures: the session's own lock already allows one call at a time.

mod changes;
mod connection;
mod metadata;
mod query;
mod values;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use rusqlite::{Connection, InterruptHandle};

use crate::error::{AppError, AppResult};
use crate::model::*;

/// SQLite has no server-level databases or schemas: the file is the `main` database, shown as
/// a single database whose tables and views hang directly from it
pub const MAIN: &str = "main";

pub struct SqliteConn {
    conn: Arc<Mutex<Connection>>,
    cancel: SqliteCancel,
}

/// Stops the running query: `sqlite3_interrupt` ends the statement in progress with
/// SQLITE_INTERRUPT, and the flag stops a script between statements (when nothing is running,
/// an interrupt is a no-op)
#[derive(Clone)]
pub struct SqliteCancel {
    handle: Arc<InterruptHandle>,
    cancelled: Arc<AtomicBool>,
}

impl SqliteCancel {
    fn new(conn: &Connection) -> Self {
        Self {
            handle: Arc::new(conn.get_interrupt_handle()),
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.handle.interrupt();
    }

    fn check(&self) -> AppResult<()> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(AppError::Cancelled);
        }
        Ok(())
    }

    /// Cleared when a run ends (not when it starts), so a cancel sent while it waited to start isn't lost
    fn reset(&self) {
        self.cancelled.store(false, Ordering::SeqCst);
    }
}

pub async fn connect(config: &ConnectionConfig) -> AppResult<(SqliteConn, SqliteCancel)> {
    let config = config.clone();
    let conn = blocking(move || connection::open(&config)).await?;
    let cancel = SqliteCancel::new(&conn);
    Ok((
        SqliteConn {
            conn: Arc::new(Mutex::new(conn)),
            cancel: cancel.clone(),
        },
        cancel,
    ))
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| AppError::msg(error.to_string()))?
}

impl SqliteConn {
    /// Runs `work` with the connection on the blocking pool
    async fn with<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Connection, &SqliteCancel) -> AppResult<T> + Send + 'static,
    ) -> AppResult<T> {
        let conn = self.conn.clone();
        let cancel = self.cancel.clone();
        blocking(move || {
            let conn = conn.lock().unwrap_or_else(PoisonError::into_inner);
            work(&conn, &cancel)
        })
        .await
    }

    pub async fn server_version(&self) -> AppResult<String> {
        self.with(|conn, _| metadata::server_version(conn)).await
    }

    pub async fn list_objects(&self, schema: &str) -> AppResult<Vec<DbObject>> {
        let schema = schema.to_string();
        self.with(move |conn, _| metadata::list_objects(conn, &schema)).await
    }

    pub async fn table_sizes(&self, schema: &str) -> AppResult<std::collections::HashMap<String, i64>> {
        let schema = schema.to_string();
        self.with(move |conn, _| metadata::table_sizes(conn, &schema)).await
    }

    pub async fn table_storage(&self, schema: &str, table: &str) -> AppResult<TableStorage> {
        let (schema, table) = (schema.to_string(), table.to_string());
        self.with(move |conn, _| metadata::table_storage(conn, &schema, &table))
            .await
    }

    pub async fn schema_graph(&self, schema: &str) -> AppResult<SchemaGraph> {
        let schema = schema.to_string();
        self.with(move |conn, _| metadata::schema_graph(conn, &schema)).await
    }

    pub async fn table_details(&self, schema: &str, table: &str) -> AppResult<TableDetails> {
        let (schema, table) = (schema.to_string(), table.to_string());
        self.with(move |conn, _| metadata::table_details(conn, &schema, &table))
            .await
    }

    pub async fn run(&self, sql: &str, single_select: bool, limit: usize) -> AppResult<QueryResult> {
        let sql = sql.to_string();
        self.with(move |conn, cancel| {
            let result = query::run(conn, cancel, &sql, single_select, limit);
            cancel.reset();
            result
        })
        .await
    }

    pub async fn apply_changes(&self, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
        let (schema, table, changes) = (schema.to_string(), table.to_string(), changes.to_vec());
        self.with(move |conn, _| changes::apply_changes(conn, &schema, &table, &changes))
            .await
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::path::PathBuf;

    use super::*;

    /// A fresh database file per test, created with `schema`
    pub(crate) fn temp_db(name: &str, schema: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tablok-sqlite-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{name}.db"));
        Connection::open(&path).unwrap().execute_batch(schema).unwrap();
        path
    }

    pub(crate) fn config(path: &std::path::Path, read_only: bool) -> ConnectionConfig {
        ConnectionConfig {
            id: "lite".into(),
            name: "Lite".into(),
            engine: Engine::Sqlite,
            host: String::new(),
            port: 0,
            username: String::new(),
            database: String::new(),
            path: path.display().to_string(),
            read_only,
            ssl_mode: SslMode::Prefer,
            ssl_root_cert: String::new(),
            encrypt: false,
            trust_cert: false,
            save_password: false,
            folder_id: None,
            tag_id: None,
            order: 0,
        }
    }

    pub(crate) fn open(path: &std::path::Path, read_only: bool) -> Connection {
        connection::open(&config(path, read_only)).unwrap()
    }

    pub(crate) fn cancel_for(conn: &Connection) -> SqliteCancel {
        SqliteCancel::new(conn)
    }

    #[test]
    fn interrupts_a_running_query_from_another_thread() {
        let path = temp_db("interrupt", "CREATE TABLE t (a INTEGER);");
        let conn = open(&path, false);
        let cancel = cancel_for(&conn);
        let stopper = cancel.clone();
        let thread = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            stopper.cancel();
        });
        // Endless recursive query: only an interrupt ends it
        let endless = "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT count(*) FROM r";
        let error = query::run(&conn, &cancel, endless, true, 10).unwrap_err();
        thread.join().unwrap();
        assert!(matches!(error, AppError::Cancelled), "{error}");

        // A cancel that arrives between statements stops the script before the next one
        let result = query::run(
            &conn,
            &cancel,
            "INSERT INTO t VALUES (1); INSERT INTO t VALUES (2)",
            false,
            10,
        );
        assert!(matches!(result, Err(AppError::Cancelled)));
        cancel.reset();
        let count: i64 = conn.query_row("SELECT count(*) FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 0);
        // After the reset the connection works as usual
        assert!(query::run(&conn, &cancel, "SELECT 1", true, 10).is_ok());
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[tokio::test]
    async fn runs_on_the_blocking_pool() {
        let path = temp_db(
            "async",
            "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO t VALUES (1, 'a');",
        );
        let (conn, _cancel) = connect(&config(&path, false)).await.unwrap();
        assert!(conn.server_version().await.unwrap().starts_with("SQLite 3."));
        let objects = conn.list_objects(MAIN).await.unwrap();
        assert_eq!(objects.len(), 1);
        let result = conn.run("SELECT * FROM t", true, 10).await.unwrap();
        assert_eq!(result.rows, vec![vec![Some("1".to_string()), Some("a".to_string())]]);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
