mod appdb;
mod commands;
mod config;
mod db;
mod error;
mod export;
mod library;
mod model;
mod saved_queries;
mod sql;

use tauri::Manager;
#[cfg(target_os = "macos")]
use tauri::{
    Emitter,
    menu::{Menu, MenuItem, PredefinedMenuItem},
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            config::init_password_store();
            let dir = app.path().app_config_dir()?;
            app.manage(db::AppState::new(
                config::ConnectionStore::load(dir.join("connections.json")),
                library::LibraryStore::load(dir.join("library.json")),
                appdb::AppDb::load(dir.join("tablok.db")),
            ));
            #[cfg(target_os = "macos")]
            install_app_menu(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::move_connection,
            commands::get_library,
            commands::save_folders,
            commands::save_tags,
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
            commands::export_result,
            commands::pick_sqlite_file,
            commands::list_history,
            commands::clear_history,
            commands::delete_history_entry,
            commands::list_saved_queries,
            commands::save_query,
            commands::rename_saved_query,
            commands::delete_saved_query,
            commands::export_sql,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Default macOS menu plus "Settings…" (⌘,) in the app menu, which opens the same dialog as the sidebar's gear button
#[cfg(target_os = "macos")]
fn install_app_menu(app: &tauri::AppHandle) -> tauri::Result<()> {
    const SETTINGS_ID: &str = "settings";
    let menu = Menu::default(app)?;
    if let Some(app_menu) = menu.items()?.first().and_then(|item| item.as_submenu().cloned()) {
        let settings = MenuItem::with_id(app, SETTINGS_ID, "Settings…", true, Some("CmdOrCtrl+,"))?;
        // After "About Tablok" and its separator
        app_menu.insert(&settings, 2)?;
        app_menu.insert(&PredefinedMenuItem::separator(app)?, 3)?;
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() == SETTINGS_ID {
            let _ = app.emit("open-settings", ());
        }
    });
    Ok(())
}
