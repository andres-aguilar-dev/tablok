pub mod postgres;
pub mod sqlserver;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::task::AbortHandle;

use crate::config::{self, ConnectionStore};
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql;
use crate::unlock::{Authenticator, UnlockStatus, Vault};

/// Maximum number of rows fetched by a query: protects the app from an unbounded SELECT on a
/// table with millions of records (the regular limit belongs in the SQL: LIMIT / TOP)
pub const MAX_ROWS: usize = 10_000;

// Only a handful of long-lived connections exist at once, so the size difference is irrelevant
#[allow(clippy::large_enum_variant)]
pub enum DbConn {
    Postgres(postgres::PgConn),
    Sqlserver(sqlserver::MsClient),
}

/// An open connection. There is one for the tree (`meta`) and one per query tab,
/// just like DBeaver: that way a long-running query doesn't block navigation.
pub struct Session {
    pub conn: tokio::sync::Mutex<DbConn>,
    pg_cancel: Option<postgres::PgCancel>,
}

impl Session {
    pub async fn open(config: &ConnectionConfig, password: &str, database: &str) -> AppResult<Self> {
        match config.engine {
            Engine::Postgres => {
                let (conn, cancel) = postgres::connect(config, password, database).await?;
                Ok(Self {
                    conn: tokio::sync::Mutex::new(DbConn::Postgres(conn)),
                    pg_cancel: Some(cancel),
                })
            }
            Engine::Sqlserver => {
                let client = sqlserver::connect(config, password, database).await?;
                Ok(Self {
                    conn: tokio::sync::Mutex::new(DbConn::Sqlserver(client)),
                    pg_cancel: None,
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
        }
    }

    pub async fn server_version(&mut self) -> AppResult<String> {
        match self {
            DbConn::Postgres(pg) => pg.server_version().await,
            DbConn::Sqlserver(ms) => sqlserver::server_version(ms).await,
        }
    }

    pub async fn list_databases(&mut self) -> AppResult<Vec<String>> {
        match self {
            DbConn::Postgres(pg) => pg.list_databases().await,
            DbConn::Sqlserver(ms) => sqlserver::list_databases(ms).await,
        }
    }

    pub async fn list_schemas(&mut self) -> AppResult<Vec<String>> {
        match self {
            DbConn::Postgres(pg) => pg.list_schemas().await,
            DbConn::Sqlserver(ms) => sqlserver::list_schemas(ms).await,
        }
    }

    pub async fn list_objects(&mut self, schema: &str) -> AppResult<Vec<DbObject>> {
        match self {
            DbConn::Postgres(pg) => pg.list_objects(schema).await,
            DbConn::Sqlserver(ms) => sqlserver::list_objects(ms, schema).await,
        }
    }

    pub async fn table_details(&mut self, schema: &str, table: &str) -> AppResult<TableDetails> {
        match self {
            DbConn::Postgres(pg) => pg.table_details(schema, table).await,
            DbConn::Sqlserver(ms) => sqlserver::table_details(ms, schema, table).await,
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
        }
    }

    pub async fn apply_changes(&mut self, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
        match self {
            DbConn::Postgres(pg) => pg.apply_changes(schema, table, changes).await,
            DbConn::Sqlserver(ms) => sqlserver::apply_changes(ms, schema, table, changes).await,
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
    /// In-memory passwords, with the unlock gate (Touch ID / Windows Hello) for saved ones
    vault: Vault,
    sessions: Mutex<HashMap<SessionKey, Arc<Session>>>,
    running: Mutex<HashMap<String, AbortHandle>>,
}

impl AppState {
    pub fn new(store: ConnectionStore, authenticator: Box<dyn Authenticator>) -> Self {
        Self {
            store,
            vault: Vault::new(authenticator),
            sessions: Mutex::new(HashMap::new()),
            running: Mutex::new(HashMap::new()),
        }
    }

    /// Caches a password the user just typed. `saved`: it's also in the system credential store.
    pub fn remember_password(&self, connection_id: &str, password: String, saved: bool) {
        self.vault.remember(connection_id, password, saved);
    }

    pub fn forget_password(&self, connection_id: &str) {
        self.vault.forget(connection_id);
    }

    /// Password already in memory (never reads the credential store nor shows the unlock prompt)
    pub fn cached_password(&self, connection_id: &str) -> Option<String> {
        self.vault.cached(connection_id)
    }

    /// Password to connect with: cached, or read from the credential store after the unlock gate
    pub async fn password(&self, config: &ConnectionConfig) -> AppResult<String> {
        if let Some(password) = self.vault.cached(&config.id) {
            return Ok(password);
        }
        if !config.save_password {
            return Err(AppError::PasswordRequired);
        }
        let id = config.id.clone();
        self.vault
            .unlock(&config.id, &config.name, move || config::saved_password(&id))
            .await
    }

    pub fn unlock_status(&self) -> UnlockStatus {
        self.vault.status()
    }

    pub fn set_unlock_required(&self, required: bool) {
        self.vault.set_required(required);
    }

    /// Disconnect: closes the sessions and forgets a saved password, so the next open unlocks it again
    pub fn disconnect(&self, connection_id: &str) {
        self.close_connection(connection_id);
        self.vault.lock(connection_id);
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
        let password = self.password(&config).await?;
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
        self.sessions
            .lock()
            .unwrap()
            .retain(|key, _| key.connection_id != connection_id);
    }

    pub fn close_slot(&self, slot: &str) {
        self.sessions.lock().unwrap().retain(|key, _| key.slot != slot);
    }

    pub fn set_running(&self, slot: &str, handle: AbortHandle) {
        self.running.lock().unwrap().insert(slot.to_string(), handle);
    }

    pub fn clear_running(&self, slot: &str) {
        self.running.lock().unwrap().remove(slot);
    }

    /// Stops a tab's query. Postgres uses the protocol's cancel request
    /// (the query ends with an error); SQL Server aborts the task and notifies the server.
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
