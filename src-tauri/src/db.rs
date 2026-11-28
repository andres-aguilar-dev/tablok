pub mod graph;
pub mod postgres;
pub mod sqlite;
pub mod sqlserver;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::task::AbortHandle;

use crate::appdb::AppDb;
use crate::config::{self, ConnectionStore};
use crate::error::{AppError, AppResult};
use crate::library::LibraryStore;
use crate::model::*;
use crate::sql;

/// Maximum number of rows fetched by a query: protects the app from an unbounded SELECT on a
/// table with millions of records (the regular limit belongs in the SQL: LIMIT / TOP)
pub const MAX_ROWS: usize = 10_000;

/// Binary values as shown in the grid: `0x` and the first 64 bytes in hex, plus the total size if longer
pub fn binary_preview(bytes: &[u8]) -> String {
    let hex: String = bytes.iter().take(64).map(|b| format!("{b:02X}")).collect();
    if bytes.len() > 64 {
        format!("0x{hex}… ({} bytes)", bytes.len())
    } else {
        format!("0x{hex}")
    }
}

// Only a handful of long-lived connections exist at once, so the size difference is irrelevant
#[allow(clippy::large_enum_variant)]
pub enum DbConn {
    Postgres(postgres::PgConn),
    Sqlserver(sqlserver::MsClient),
    Sqlite(sqlite::SqliteConn),
}

/// An open connection. There is one for the tree (`meta`) and one per query tab,
/// just like DBeaver: that way a long-running query doesn't block navigation.
pub struct Session {
    pub conn: tokio::sync::Mutex<DbConn>,
    pg_cancel: Option<postgres::PgCancel>,
    sqlite_cancel: Option<sqlite::SqliteCancel>,
}

impl Session {
    pub async fn open(config: &ConnectionConfig, password: &str, database: &str) -> AppResult<Self> {
        match config.engine {
            Engine::Postgres => {
                let (conn, cancel) = postgres::connect(config, password, database).await?;
                Ok(Self {
                    conn: tokio::sync::Mutex::new(DbConn::Postgres(conn)),
                    pg_cancel: Some(cancel),
                    sqlite_cancel: None,
                })
            }
            Engine::Sqlserver => {
                let client = sqlserver::connect(config, password, database).await?;
                Ok(Self {
                    conn: tokio::sync::Mutex::new(DbConn::Sqlserver(client)),
                    pg_cancel: None,
                    sqlite_cancel: None,
                })
            }
            // No password: the file is opened directly (`database` is always `main`)
            Engine::Sqlite => {
                let (conn, cancel) = sqlite::connect(config).await?;
                Ok(Self {
                    conn: tokio::sync::Mutex::new(DbConn::Sqlite(conn)),
                    pg_cancel: None,
                    sqlite_cancel: Some(cancel),
                })
            }
        }
    }
}

impl DbConn {
    pub fn engine(&self) -> Engine {
        match self {
            DbConn::Postgres(_) => Engine::Postgres,
            DbConn::Sqlserver(_) => Engine::Sqlserver,
            DbConn::Sqlite(_) => Engine::Sqlite,
        }
    }

    pub async fn server_version(&mut self) -> AppResult<String> {
        match self {
            DbConn::Postgres(pg) => pg.server_version().await,
            DbConn::Sqlserver(ms) => sqlserver::server_version(ms).await,
            DbConn::Sqlite(lite) => lite.server_version().await,
        }
    }

    pub async fn list_databases(&mut self) -> AppResult<Vec<String>> {
        match self {
            DbConn::Postgres(pg) => pg.list_databases().await,
            DbConn::Sqlserver(ms) => sqlserver::list_databases(ms).await,
            DbConn::Sqlite(_) => Ok(vec![sqlite::MAIN.to_string()]),
        }
    }

    pub async fn list_schemas(&mut self) -> AppResult<Vec<String>> {
        match self {
            DbConn::Postgres(pg) => pg.list_schemas().await,
            DbConn::Sqlserver(ms) => sqlserver::list_schemas(ms).await,
            DbConn::Sqlite(_) => Ok(vec![sqlite::MAIN.to_string()]),
        }
    }

    pub async fn list_objects(&mut self, schema: &str) -> AppResult<Vec<DbObject>> {
        match self {
            DbConn::Postgres(pg) => pg.list_objects(schema).await,
            DbConn::Sqlserver(ms) => sqlserver::list_objects(ms, schema).await,
            DbConn::Sqlite(lite) => lite.list_objects(schema).await,
        }
    }

    /// Size on disk of each table of the schema (tables whose size can't be read are left out)
    pub async fn table_sizes(&mut self, schema: &str) -> AppResult<HashMap<String, i64>> {
        match self {
            DbConn::Postgres(pg) => pg.table_sizes(schema).await,
            DbConn::Sqlserver(ms) => sqlserver::table_sizes(ms, schema).await,
            DbConn::Sqlite(lite) => lite.table_sizes(schema).await,
        }
    }

    pub async fn table_storage(&mut self, schema: &str, table: &str) -> AppResult<TableStorage> {
        match self {
            DbConn::Postgres(pg) => pg.table_storage(schema, table).await,
            DbConn::Sqlserver(ms) => sqlserver::table_storage(ms, schema, table).await,
            DbConn::Sqlite(lite) => lite.table_storage(schema, table).await,
        }
    }

    /// The schema's tables with their columns, and the foreign keys between them
    pub async fn schema_graph(&mut self, schema: &str) -> AppResult<SchemaGraph> {
        match self {
            DbConn::Postgres(pg) => pg.schema_graph(schema).await,
            DbConn::Sqlserver(ms) => sqlserver::schema_graph(ms, schema).await,
            DbConn::Sqlite(lite) => lite.schema_graph(schema).await,
        }
    }

    pub async fn table_details(&mut self, schema: &str, table: &str) -> AppResult<TableDetails> {
        match self {
            DbConn::Postgres(pg) => pg.table_details(schema, table).await,
            DbConn::Sqlserver(ms) => sqlserver::table_details(ms, schema, table).await,
            DbConn::Sqlite(lite) => lite.table_details(schema, table).await,
        }
    }

    /// A SELECT is read with a server-side row cap; anything else runs as a script
    pub async fn run(&mut self, sql_text: &str) -> AppResult<QueryResult> {
        let limit = MAX_ROWS;
        let engine = self.engine();
        let statements = sql::split_statements(sql_text, engine);
        if statements.is_empty() {
            return Err(AppError::msg("Nothing to run"));
        }
        let single_select = statements.len() == 1 && sql::is_select(&statements[0], engine);
        match (self, single_select) {
            (DbConn::Postgres(pg), true) => pg.run_select(&statements[0], limit).await,
            (DbConn::Postgres(pg), false) => pg.run_script(sql_text, limit).await,
            (DbConn::Sqlserver(ms), true) => sqlserver::run_select(ms, &statements[0], limit).await,
            (DbConn::Sqlserver(ms), false) => sqlserver::run_script(ms, sql_text, limit).await,
            // SQLite runs the original text statement by statement, split by its own parser
            (DbConn::Sqlite(lite), single_select) => lite.run(sql_text, single_select, limit).await,
        }
    }

    pub async fn apply_changes(&mut self, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
        match self {
            DbConn::Postgres(pg) => pg.apply_changes(schema, table, changes).await,
            DbConn::Sqlserver(ms) => sqlserver::apply_changes(ms, schema, table, changes).await,
            DbConn::Sqlite(lite) => lite.apply_changes(schema, table, changes).await,
        }
    }
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct SessionKey {
    connection_id: String,
    database: String,
    slot: String,
}

pub const META_SLOT: &str = "meta";

pub struct AppState {
    pub store: ConnectionStore,
    /// Sidebar folders and tag definitions
    pub library: LibraryStore,
    /// `tablok.db`: query history
    pub appdb: AppDb,
    /// In-memory passwords (those not saved in the system credential store last for the lifetime of the app)
    passwords: Mutex<HashMap<String, String>>,
    sessions: Mutex<HashMap<SessionKey, Arc<Session>>>,
    running: Mutex<HashMap<String, AbortHandle>>,
}

impl AppState {
    pub fn new(store: ConnectionStore, library: LibraryStore, appdb: AppDb) -> Self {
        Self {
            store,
            library,
            appdb,
            passwords: Mutex::new(HashMap::new()),
            sessions: Mutex::new(HashMap::new()),
            running: Mutex::new(HashMap::new()),
        }
    }

    pub fn remember_password(&self, connection_id: &str, password: String) {
        self.passwords
            .lock()
            .unwrap()
            .insert(connection_id.to_string(), password);
    }

    pub fn forget_password(&self, connection_id: &str) {
        self.passwords.lock().unwrap().remove(connection_id);
    }

    /// Password to connect with: cached in memory, or read once from the system credential store
    pub fn password(&self, config: &ConnectionConfig) -> AppResult<String> {
        if !config.needs_password() {
            return Ok(String::new());
        }
        if let Some(password) = self.passwords.lock().unwrap().get(&config.id) {
            return Ok(password.clone());
        }
        if config.save_password
            && let Some(password) = config::saved_password(&config.id)
        {
            self.remember_password(&config.id, password.clone());
            return Ok(password);
        }
        Err(AppError::PasswordRequired)
    }

    /// Open session for (connection, database, slot); creates it if it doesn't exist or has dropped
    pub async fn session(&self, connection_id: &str, database: &str, slot: &str) -> AppResult<Arc<Session>> {
        let key = SessionKey {
            connection_id: connection_id.to_string(),
            database: database.to_string(),
            slot: slot.to_string(),
        };
        if let Some(session) = self.sessions.lock().unwrap().get(&key).cloned() {
            let closed = match session.conn.try_lock() {
                Ok(conn) => matches!(&*conn, DbConn::Postgres(pg) if pg.is_closed()),
                Err(_) => false,
            };
            if !closed {
                return Ok(session);
            }
        }

        let config = self.store.get(connection_id)?;
        let password = self.password(&config)?;
        let session = Arc::new(Session::open(&config, &password, database).await?);
        self.sessions.lock().unwrap().insert(key, session.clone());
        Ok(session)
    }

    /// Discards the session after a connection error, so it reconnects on the next attempt
    pub fn check<T>(&self, connection_id: &str, database: &str, slot: &str, result: AppResult<T>) -> AppResult<T> {
        if let Err(AppError::Connection(_)) = &result {
            self.sessions
                .lock()
                .unwrap()
                .retain(|key, _| !(key.connection_id == connection_id && key.database == database && key.slot == slot));
        }
        result
    }

    pub fn close_connection(&self, connection_id: &str) {
        self.discard_sessions(|key| key.connection_id == connection_id);
    }

    pub fn close_slot(&self, slot: &str) {
        self.discard_sessions(|key| key.slot == slot);
    }

    /// Drops the matching sessions. A SQLite query still running in one is interrupted: its blocking
    /// work holds the session (and the file's lock) until it ends, and once the session is out of
    /// the map `cancel` can't reach it.
    fn discard_sessions(&self, discard: impl Fn(&SessionKey) -> bool) {
        self.sessions.lock().unwrap().retain(|key, session| {
            if !discard(key) {
                return true;
            }
            if let Some(cancel) = &session.sqlite_cancel {
                cancel.cancel();
            }
            false
        });
    }

    pub fn set_running(&self, slot: &str, handle: AbortHandle) {
        self.running.lock().unwrap().insert(slot.to_string(), handle);
    }

    pub fn clear_running(&self, slot: &str) {
        self.running.lock().unwrap().remove(slot);
    }

    /// Stops a tab's query. Postgres uses the protocol's cancel request and SQLite interrupts the
    /// statement (the query ends with an error); SQL Server aborts the task and notifies the server.
    pub async fn cancel(&self, slot: &str) -> AppResult<()> {
        let sessions: Vec<(SessionKey, Arc<Session>)> = self
            .sessions
            .lock()
            .unwrap()
            .iter()
            .filter(|(key, _)| key.slot == slot)
            .map(|(key, session)| (key.clone(), session.clone()))
            .collect();

        for (key, session) in sessions {
            if let Some(cancel) = &session.pg_cancel {
                cancel.cancel().await?;
                continue;
            }
            // Aborting the task wouldn't stop SQLite's blocking work: interrupt it instead, and only
            // while a query runs (`run_query` clears it when the query ends)
            if let Some(cancel) = &session.sqlite_cancel {
                if self.running.lock().unwrap().contains_key(slot) {
                    cancel.cancel();
                }
                continue;
            }
            // With no query in progress there is nothing to cancel (sending an attention anyway would leave the connection waiting)
            let Some(handle) = self.running.lock().unwrap().remove(slot) else {
                continue;
            };
            handle.abort();
            let mut conn = session.conn.lock().await;
            if let DbConn::Sqlserver(ms) = &mut *conn {
                let attention = tokio::time::timeout(std::time::Duration::from_secs(5), ms.cancel_query()).await;
                if !matches!(attention, Ok(Ok(()))) {
                    drop(conn);
                    self.sessions.lock().unwrap().remove(&key);
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::db::sqlite::tests::{config, temp_db};

    /// Never ends on its own: only a cancel stops it
    const ENDLESS: &str = "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT count(*) FROM r";

    fn state(name: &str) -> AppState {
        let dir = config::tests::temp_dir(name);
        let state = AppState::new(
            ConnectionStore::load(dir.join("connections.json")),
            LibraryStore::load(dir.join("library.json")),
            AppDb::load(dir.join("tablok.db")),
        );
        let path = temp_db(name, "CREATE TABLE t (a);");
        state.store.upsert(config(&path, false)).unwrap();
        state
    }

    /// Starts the endless query in a tab, the way `run_query` does
    async fn start(state: &AppState, tab: &str) -> tokio::task::JoinHandle<AppResult<QueryResult>> {
        let session = state.session("lite", sqlite::MAIN, tab).await.unwrap();
        let task = tokio::spawn(async move { session.conn.lock().await.run(ENDLESS).await });
        state.set_running(tab, task.abort_handle());
        tokio::time::sleep(Duration::from_millis(150)).await;
        task
    }

    #[tokio::test]
    async fn cancels_and_closes_running_sqlite_queries() {
        let state = state("app-cancel");
        // No password is needed to open a SQLite session
        let task = start(&state, "tab-1").await;
        state.cancel("tab-1").await.unwrap();
        let outcome = tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(outcome, Err(AppError::Cancelled)));
        state.clear_running("tab-1");

        // Without a running query, cancelling does nothing: the next query runs normally
        state.cancel("tab-1").await.unwrap();
        let session = state.session("lite", sqlite::MAIN, "tab-1").await.unwrap();
        assert!(session.conn.lock().await.run("SELECT 1").await.is_ok());

        // Closing the tab (or disconnecting) while a query runs stops it too
        let task = start(&state, "tab-2").await;
        state.close_slot("tab-2");
        let outcome = tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(outcome, Err(AppError::Cancelled)));
        let task = start(&state, "tab-3").await;
        state.close_connection("lite");
        let outcome = tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(outcome, Err(AppError::Cancelled)));
    }
}
