mod commands;
mod config;
mod db;
mod error;
mod export;
mod model;
mod sql;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            config::init_keychain();
            let path = app.path().app_config_dir()?.join("connections.json");
            app.manage(db::AppState::new(config::ConnectionStore::load(path)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::test_connection,
            commands::unlock_connection,
            commands::disconnect,
            commands::list_databases,
            commands::list_schemas,
            commands::list_objects,
            commands::table_details,
            commands::run_query,
            commands::cancel_query,
            commands::apply_changes,
            commands::close_tab,
            commands::export_xlsx,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
