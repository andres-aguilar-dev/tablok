mod commands;
mod config;
mod db;
mod error;
mod export;
mod model;
mod sql;
mod unlock;

use tauri::Manager;
#[cfg(target_os = "macos")]
use tauri::{
    Emitter,
    menu::{Menu, MenuItem, PredefinedMenuItem},
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_dialog::init());
    // Touch ID for saved passwords on macOS. Only used from Rust: the webview gets no biometric permission.
    // (Windows Hello needs no plugin: see `unlock::WindowsHello`.)
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_biometric::init());
    builder
        .setup(|app| {
            config::init_password_store();
            let path = app.path().app_config_dir()?.join("connections.json");
            let authenticator = unlock::platform_authenticator(app.handle());
            app.manage(db::AppState::new(config::ConnectionStore::load(path), authenticator));
            #[cfg(target_os = "macos")]
            install_app_menu(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::test_connection,
            commands::unlock_connection,
            commands::disconnect,
            commands::unlock_status,
            commands::set_unlock_required,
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
