use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::config;
use crate::db::{AppState, META_SLOT, Session};
use crate::error::{AppError, AppResult};
use crate::model::*;

#[tauri::command]
pub fn list_connections(state: State<'_, AppState>) -> Vec<ConnectionConfig> {
    state.store.list()
}

/// Creates or updates a connection. `password: None` keeps the existing password.
#[tauri::command]
pub fn save_connection(
    state: State<'_, AppState>,
    mut connection: ConnectionConfig,
    password: Option<String>,
) -> AppResult<ConnectionConfig> {
    if connection.id.is_empty() {
        connection.id = uuid::Uuid::new_v4().to_string();
    }
    match (&password, connection.save_password) {
        (Some(password), true) => config::keychain_set(&connection.id, password)?,
        (None, true) => {
            // Password saving was just turned on: move the in-memory password to the Keychain
            if let Ok(existing) = state.password(&connection) {
                config::keychain_set(&connection.id, &existing)?;
            }
        }
        (_, false) => config::keychain_delete(&connection.id),
    }
    if let Some(password) = password {
        state.remember_password(&connection.id, password);
    }
    state.store.upsert(connection.clone())?;
    // The configuration changed: open sessions are now stale
    state.close_connection(&connection.id);
    Ok(connection)
}

#[tauri::command]
pub fn delete_connection(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.close_connection(&id);
    state.forget_password(&id);
    config::keychain_delete(&id);
    state.store.remove(&id)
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

/// Runs a tab's SQL in its own session. Runs in a separate task so it can be aborted.
#[tauri::command]
pub async fn run_query(state: State<'_, AppState>, request: QueryRequest) -> AppResult<QueryResult> {
    let QueryRequest {
        tab_id,
        connection_id,
        database,
        sql,
    } = request;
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
    state.check(&connection_id, &database, &tab_id, result)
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
}

/// Asks where to save and writes the result as a plain .xlsx (header row + records, no styling).
/// Returns the saved path, or `None` if the dialog was cancelled.
#[tauri::command]
pub async fn export_xlsx(app: AppHandle, request: ExportRequest) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(format!("{}.xlsx", request.file_name))
        .add_filter("Excel", &["xlsx"]);
    if let Ok(downloads) = app.path().download_dir() {
        dialog = dialog.set_directory(downloads);
    }
    dialog.save_file(move |path| {
        let _ = tx.send(path);
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| AppError::msg(error.to_string()))?;

    tauri::async_runtime::spawn_blocking(move || write_xlsx(&request, &path).map(|_| path.display().to_string()))
        .await
        .map_err(|error| AppError::msg(error.to_string()))?
        .map(Some)
}

fn write_xlsx(request: &ExportRequest, path: &std::path::Path) -> AppResult<()> {
    let xlsx = |error: rust_xlsxwriter::XlsxError| AppError::msg(format!("Could not create the Excel file: {error}"));
    let mut workbook = rust_xlsxwriter::Workbook::new();
    let sheet = workbook.add_worksheet();
    for (col, column) in request.columns.iter().enumerate() {
        sheet.write_string(0, col as u16, &column.name).map_err(xlsx)?;
    }
    for (index, row) in request.rows.iter().enumerate() {
        let row_number = index as u32 + 1;
        for (col, (cell, column)) in row.iter().zip(&request.columns).enumerate() {
            let Some(value) = cell else { continue };
            match number(value).filter(|_| column.numeric) {
                Some(number) => sheet.write_number(row_number, col as u16, number),
                None => sheet.write_string(row_number, col as u16, value),
            }
            .map_err(xlsx)?;
        }
    }
    sheet.autofit();
    workbook.save(path).map_err(xlsx)
}

/// Only as a number if Excel can store it without losing digits (max. 15 significant); otherwise it stays as text
fn number(value: &str) -> Option<f64> {
    let digits = value
        .trim_start_matches(['-', '+'])
        .trim_start_matches(['0', '.'])
        .chars()
        .filter(char::is_ascii_digit)
        .count();
    if digits > 15 {
        return None;
    }
    value.parse::<f64>().ok().filter(|n| n.is_finite())
}

#[cfg(test)]
mod tests {
    use super::number;

    #[test]
    fn exports_plain_numbers_as_numbers() {
        assert_eq!(number("42"), Some(42.0));
        assert_eq!(number("-3.25"), Some(-3.25));
        assert_eq!(number("+7"), Some(7.0));
        assert_eq!(number("1e3"), Some(1000.0));
        assert_eq!(number("0.000001"), Some(0.000001));
    }

    #[test]
    fn keeps_values_that_would_lose_digits_as_text() {
        // 15 significant digits fit in a double; 16 may not
        assert_eq!(number("123456789012345"), Some(123456789012345.0));
        assert_eq!(number("1234567890123456"), None);
        assert_eq!(number("-1234567890.123456"), None);
        // Leading zeros are not significant
        assert_eq!(number("0.00012345678901234"), Some(0.00012345678901234));
    }

    #[test]
    fn keeps_non_numbers_as_text() {
        for value in ["", "abc", "1,5", "$10", " 1", "NaN", "inf", "-infinity", "12-3"] {
            assert_eq!(number(value), None, "{value:?}");
        }
    }
}
