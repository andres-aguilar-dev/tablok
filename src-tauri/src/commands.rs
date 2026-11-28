use std::path::Path;

use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::appdb::{self, HistoryEntry};
use crate::db::{AppState, META_SLOT, Session};
use crate::error::{AppError, AppResult};
use crate::i18n::tr;
use crate::library::{Folder, Library, Tag};
use crate::model::*;
use crate::saved_queries::{SavedQuery, SavedQueryInput};
use crate::{config, export};

#[tauri::command]
pub fn list_connections(state: State<'_, AppState>) -> Vec<ConnectionConfig> {
    state.store.list()
}

/// Creates or updates a connection. `password: None` keeps the existing password.
#[tauri::command]
pub fn save_connection(
    state: State<'_, AppState>,
    connection: ConnectionConfig,
    password: Option<String>,
) -> AppResult<ConnectionConfig> {
    let mut connection = connection.normalized();
    // A SQLite file has no password: nothing goes to the credential store
    let password = password.filter(|_| connection.needs_password());
    if connection.id.is_empty() {
        connection.id = uuid::Uuid::new_v4().to_string();
    }
    match (&password, connection.save_password) {
        (Some(password), true) => config::save_password(&connection.id, password)?,
        (None, true) => {
            // Password saving was just turned on: move the in-memory password to the credential store
            if let Ok(existing) = state.password(&connection) {
                config::save_password(&connection.id, &existing)?;
            }
        }
        (_, false) => config::delete_saved_password(&connection.id),
    }
    if let Some(password) = password {
        state.remember_password(&connection.id, password);
    }
    connection.folder_id = connection.folder_id.filter(|id| state.library.has_folder(id));
    connection.tag_id = connection.tag_id.filter(|id| state.library.has_tag(id));
    let connection = state.store.upsert(connection)?;
    // The configuration changed: open sessions are now stale
    state.close_connection(&connection.id);
    Ok(connection)
}

/// Moves a connection to a folder (`None`: the root) at `index` among its connections. Unlike
/// `save_connection`, its sessions stay open. Returns every connection.
#[tauri::command]
pub fn move_connection(
    state: State<'_, AppState>,
    id: String,
    folder_id: Option<String>,
    index: usize,
) -> AppResult<Vec<ConnectionConfig>> {
    let folder_id = folder_id.filter(|folder| state.library.has_folder(folder));
    state.store.move_to(&id, folder_id, index)
}

/// Folders and tag definitions (`library.json`)
#[tauri::command]
pub fn get_library(state: State<'_, AppState>) -> Library {
    state.library.get()
}

/// Replaces the folders (new ones without an id). The connections of deleted folders go back to the root.
#[tauri::command]
pub fn save_folders(state: State<'_, AppState>, folders: Vec<Folder>) -> AppResult<Library> {
    let (library, removed) = state.library.save_folders(folders)?;
    state.store.clear_folders(&removed)?;
    Ok(library)
}

/// Replaces the tags (new ones without an id). Deleted tags are cleared from their connections.
#[tauri::command]
pub fn save_tags(state: State<'_, AppState>, tags: Vec<Tag>) -> AppResult<Library> {
    let (library, removed) = state.library.save_tags(tags)?;
    state.store.clear_tags(&removed)?;
    Ok(library)
}

#[tauri::command]
pub fn delete_connection(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.close_connection(&id);
    state.forget_password(&id);
    config::delete_saved_password(&id);
    state.store.remove(&id)?;
    state.appdb.delete_connection_queries(&id)?;
    state.appdb.delete_connection_diagrams(&id)?;
    Ok(())
}

/// Tests a connection (saved or not) and returns the server version
#[tauri::command]
pub async fn test_connection(
    state: State<'_, AppState>,
    connection: ConnectionConfig,
    password: Option<String>,
) -> AppResult<String> {
    let password = match password {
        Some(password) => password,
        None => state.password(&connection)?,
    };
    let session = Session::open(&connection, &password, connection.default_database()).await?;
    let mut conn = session.conn.lock().await;
    conn.server_version().await
}

/// Password prompted on connect (for connections that don't save it): validated by connecting
#[tauri::command]
pub async fn unlock_connection(state: State<'_, AppState>, id: String, password: String) -> AppResult<()> {
    let connection = state.store.get(&id)?;
    Session::open(&connection, &password, connection.default_database()).await?;
    state.remember_password(&id, password);
    Ok(())
}

#[tauri::command]
pub fn disconnect(state: State<'_, AppState>, id: String) {
    state.close_connection(&id);
}

#[tauri::command]
pub async fn list_databases(state: State<'_, AppState>, connection_id: String) -> AppResult<Vec<String>> {
    let database = state.store.get(&connection_id)?.default_database().to_string();
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.list_databases().await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

#[tauri::command]
pub async fn list_schemas(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
) -> AppResult<Vec<String>> {
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.list_schemas().await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

#[tauri::command]
pub async fn list_objects(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
) -> AppResult<Vec<DbObject>> {
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.list_objects(&schema).await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

/// Size of each table of the schema; empty when the server doesn't say (permissions, no dbstat…)
#[tauri::command]
pub async fn table_sizes(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
) -> AppResult<std::collections::HashMap<String, i64>> {
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.table_sizes(&schema).await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

#[tauri::command]
pub async fn table_storage(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
    table: String,
) -> AppResult<TableStorage> {
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.table_storage(&schema, &table).await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

#[tauri::command]
pub async fn table_details(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
    table: String,
) -> AppResult<TableDetails> {
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.table_details(&schema, &table).await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

/// Tables, columns and foreign keys of a schema, for its diagram
#[tauri::command]
pub async fn schema_graph(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
) -> AppResult<SchemaGraph> {
    let result = async {
        let session = state.session(&connection_id, &database, META_SLOT).await?;
        let mut conn = session.conn.lock().await;
        conn.schema_graph(&schema).await
    }
    .await;
    state.check(&connection_id, &database, META_SLOT, result)
}

/// Runs a tab's SQL in its own session. Runs in a separate task so it can be aborted.
#[tauri::command]
pub async fn run_query(state: State<'_, AppState>, request: QueryRequest) -> AppResult<QueryResult> {
    let QueryRequest {
        tab_id,
        connection_id,
        database,
        sql,
        record,
    } = request;
    let recorded = record.then(|| sql.clone());
    let result = async {
        let session = state.session(&connection_id, &database, &tab_id).await?;
        let task = tokio::spawn(async move {
            let mut conn = session.conn.lock().await;
            conn.run(&sql).await
        });
        state.set_running(&tab_id, task.abort_handle());
        let outcome = task.await;
        state.clear_running(&tab_id);
        match outcome {
            Ok(result) => result,
            Err(error) if error.is_cancelled() => Err(AppError::Cancelled),
            Err(error) => Err(AppError::msg(error.to_string())),
        }
    }
    .await;
    let result = state.check(&connection_id, &database, &tab_id, result);
    // Asking for the password isn't a run: the frontend retries once it has it. A cancelled
    // query counts as failed.
    if let Some(sql) = recorded
        && !matches!(result, Err(AppError::PasswordRequired))
        && let Err(error) = state
            .appdb
            .record_history(&connection_id, &database, &sql, result.is_ok(), appdb::now_ms())
    {
        eprintln!("Could not add the query to the history: {error}");
    }
    result
}

#[tauri::command]
pub async fn cancel_query(state: State<'_, AppState>, tab_id: String) -> AppResult<()> {
    state.cancel(&tab_id).await
}

#[tauri::command]
pub async fn apply_changes(state: State<'_, AppState>, request: ApplyChangesRequest) -> AppResult<u64> {
    let ApplyChangesRequest {
        tab_id,
        connection_id,
        database,
        schema,
        table,
        changes,
    } = request;
    let result = async {
        let session = state.session(&connection_id, &database, &tab_id).await?;
        let mut conn = session.conn.lock().await;
        conn.apply_changes(&schema, &table, &changes).await
    }
    .await;
    state.check(&connection_id, &database, &tab_id, result)
}

/// The tab was closed: close its session
#[tauri::command]
pub fn close_tab(state: State<'_, AppState>, tab_id: String) {
    state.close_slot(&tab_id);
    // And the session of the tab's foreign key lookups (the frontend runs them on `fk:<tab id>`)
    state.close_slot(&format!("fk:{tab_id}"));
}

/// Language of the native UI (menu, file dialogs), from the frontend's settings
#[tauri::command]
pub fn set_language(app: AppHandle, language: String) -> AppResult<()> {
    crate::i18n::set(crate::i18n::Language::from_code(&language));
    #[cfg(target_os = "macos")]
    crate::build_app_menu(&app)
        .and_then(|menu| app.set_menu(menu))
        .map_err(|error| AppError::msg(error.to_string()))?;
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

/// Asks for a SQLite database file, starting in the folder of `current` if there is one. Returns
/// its path, or `None` if the dialog was cancelled.
#[tauri::command]
pub async fn pick_sqlite_file(app: AppHandle, current: Option<String>) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_title(tr("Open SQLite database", "Abrir base de datos SQLite"));
    // The macOS panel has no file type menu (rfd merges every filter into one list of allowed
    // extensions), so a filter would hide database files with other extensions or none at all
    #[cfg(not(target_os = "macos"))]
    {
        dialog = dialog
            .add_filter(
                tr("SQLite database", "Base de datos SQLite"),
                &["sqlite", "sqlite3", "db"],
            )
            .add_filter(tr("All files", "Todos los archivos"), &["*"]);
    }
    if let Some(folder) = current
        .as_deref()
        .map(str::trim)
        .and_then(|path| Path::new(path).parent())
        .filter(|folder| folder.is_dir())
    {
        dialog = dialog.set_directory(folder);
    }
    dialog.pick_file(move |path| {
        let _ = tx.send(path);
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| AppError::msg(error.to_string()))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Asks for the CA certificate file of a Postgres connection (PEM), starting in the folder of
/// `current` if there is one. Returns its path, or `None` if the dialog was cancelled.
#[tauri::command]
pub async fn pick_certificate_file(app: AppHandle, current: Option<String>) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_title(tr("Choose CA certificate", "Elegir certificado CA"));
    // No filter on macOS, as in `pick_sqlite_file`
    #[cfg(not(target_os = "macos"))]
    {
        dialog = dialog
            .add_filter(tr("Certificates", "Certificados"), &["pem", "crt", "cer"])
            .add_filter(tr("All files", "Todos los archivos"), &["*"]);
    }
    if let Some(folder) = current
        .as_deref()
        .map(str::trim)
        .and_then(|path| Path::new(path).parent())
        .filter(|folder| folder.is_dir())
    {
        dialog = dialog.set_directory(folder);
    }
    dialog.pick_file(move |path| {
        let _ = tx.send(path);
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| AppError::msg(error.to_string()))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Asks where to save and writes the result as .xlsx, .csv or .json (see `export.rs`).
/// Returns the saved path, or `None` if the dialog was cancelled.
#[tauri::command]
pub async fn export_result(app: AppHandle, request: ExportRequest) -> AppResult<Option<String>> {
    export::export_result(&app, request).await
}

/// Query history, newest first; `search` filters by SQL or database
#[tauri::command]
pub fn list_history(state: State<'_, AppState>, search: Option<String>) -> AppResult<Vec<HistoryEntry>> {
    state.appdb.list_history(search.as_deref())
}

#[tauri::command]
pub fn clear_history(state: State<'_, AppState>) -> AppResult<()> {
    state.appdb.clear_history()
}

#[tauri::command]
pub fn delete_history_entry(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.appdb.delete_history_entry(id)
}

/// Saved queries (of one connection, or all of them), by name
#[tauri::command]
pub fn list_saved_queries(state: State<'_, AppState>, connection_id: Option<String>) -> AppResult<Vec<SavedQuery>> {
    state.appdb.list_saved_queries(connection_id.as_deref())
}

/// Creates a saved query (`id: None`) or updates one
#[tauri::command]
pub fn save_query(state: State<'_, AppState>, query: SavedQueryInput) -> AppResult<SavedQuery> {
    state.appdb.save_query(query, appdb::now_ms())
}

#[tauri::command]
pub fn rename_saved_query(state: State<'_, AppState>, id: String, name: String) -> AppResult<SavedQuery> {
    state.appdb.rename_saved_query(&id, &name, appdb::now_ms())
}

#[tauri::command]
pub fn delete_saved_query(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.appdb.delete_saved_query(&id)
}

/// Asks where to save and writes `sql` as `<file_name>.sql`. Returns the saved path, or `None` if
/// the dialog was cancelled.
#[tauri::command]
pub async fn export_sql(app: AppHandle, file_name: String, sql: String) -> AppResult<Option<String>> {
    export::export_sql(&app, &file_name, sql).await
}

/// Asks where to save and writes `svg` as `<file_name>.svg`. Returns the saved path, or `None` if
/// the dialog was cancelled.
#[tauri::command]
pub async fn export_svg(app: AppHandle, file_name: String, svg: String) -> AppResult<Option<String>> {
    export::export_svg(&app, &file_name, svg).await
}

/// The saved diagram layout (JSON text) of a schema, if any
#[tauri::command]
pub fn get_diagram(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
) -> AppResult<Option<String>> {
    state.appdb.get_diagram(&connection_id, &database, &schema)
}

/// Saves (or replaces) the diagram layout of a schema
#[tauri::command]
pub fn save_diagram(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
    layout: String,
) -> AppResult<()> {
    state
        .appdb
        .save_diagram(&connection_id, &database, &schema, &layout, appdb::now_ms())
}

#[tauri::command]
pub fn delete_diagram(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    schema: String,
) -> AppResult<()> {
    state.appdb.delete_diagram(&connection_id, &database, &schema)
}
