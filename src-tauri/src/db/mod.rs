pub mod postgres;
pub mod sqlserver;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::task::AbortHandle;

use crate::config::{self, ConnectionStore};
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql;

/// Tope de filas que se traen de una consulta: protege la app de un SELECT sin límite sobre una
/// tabla de millones de registros (el límite normal va en el SQL: LIMIT / TOP)
pub const MAX_ROWS: usize = 10_000;

pub enum DbConn {
    Postgres(postgres::PgConn),
    Sqlserver(sqlserver::MsClient),
}

/// Una conexión abierta. Hay una para el árbol (`meta`) y una por pestaña de consulta,
/// igual que DBeaver: así una consulta larga no bloquea la navegación.
pub struct Session {
    pub conn: tokio::sync::Mutex<DbConn>,
    pg_cancel: Option<postgres::PgCancel>,
}

impl Session {
    pub async fn open(config: &ConnectionConfig, password: &str, database: &str) -> AppResult<Self> {
        match config.engine {
            Engine::Postgres => {
                let (conn, cancel) = postgres::connect(config, password, database).await?;
                Ok(Self { conn: tokio::sync::Mutex::new(DbConn::Postgres(conn)), pg_cancel: Some(cancel) })
            }
            Engine::Sqlserver => {
                let client = sqlserver::connect(config, password, database).await?;
                Ok(Self { conn: tokio::sync::Mutex::new(DbConn::Sqlserver(client)), pg_cancel: None })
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

    /// Un SELECT se lee con tope de filas en el servidor; cualquier otra cosa se ejecuta como script
    pub async fn run(&mut self, sql_text: &str) -> AppResult<QueryResult> {
        let limit = MAX_ROWS;
        let engine = self.engine();
        let statements = sql::split_statements(sql_text, engine);
        if statements.is_empty() {
            return Err(AppError::msg("No hay nada que ejecutar"));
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
    /// Contraseñas en memoria (las que no se guardan en el Llavero duran lo que dure la app)
    passwords: Mutex<HashMap<String, String>>,
    sessions: Mutex<HashMap<SessionKey, Arc<Session>>>,
    running: Mutex<HashMap<String, AbortHandle>>,
}

impl AppState {
    pub fn new(store: ConnectionStore) -> Self {
        Self {
            store,
            passwords: Mutex::new(HashMap::new()),
            sessions: Mutex::new(HashMap::new()),
            running: Mutex::new(HashMap::new()),
        }
    }

    pub fn remember_password(&self, connection_id: &str, password: String) {
        self.passwords.lock().unwrap().insert(connection_id.to_string(), password);
    }

    pub fn forget_password(&self, connection_id: &str) {
        self.passwords.lock().unwrap().remove(connection_id);
    }

    pub fn password(&self, config: &ConnectionConfig) -> AppResult<String> {
        if let Some(password) = self.passwords.lock().unwrap().get(&config.id) {
            return Ok(password.clone());
        }
        if config.save_password {
            if let Some(password) = config::keychain_get(&config.id) {
                self.remember_password(&config.id, password.clone());
                return Ok(password);
            }
        }
        Err(AppError::PasswordRequired)
    }

    /// Sesión abierta para (conexión, base, slot); la crea si no existe o si se cayó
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

    /// Descarta la sesión después de un error de conexión, para reconectar en el próximo intento
    pub fn check<T>(&self, connection_id: &str, database: &str, slot: &str, result: AppResult<T>) -> AppResult<T> {
        if let Err(AppError::Connection(_)) = &result {
            self.sessions.lock().unwrap().retain(|key, _| {
                !(key.connection_id == connection_id && key.database == database && key.slot == slot)
            });
        }
        result
    }

    pub fn close_connection(&self, connection_id: &str) {
        self.sessions.lock().unwrap().retain(|key, _| key.connection_id != connection_id);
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

    /// Para la consulta de una pestaña. En Postgres se usa el pedido de cancelación del protocolo
    /// (la consulta termina con error); en SQL Server se corta la tarea y se avisa al servidor.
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
            // Sin consulta en curso no hay nada que cancelar (avisar igual dejaría la conexión esperando)
            let Some(handle) = self.running.lock().unwrap().remove(slot) else { continue };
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
