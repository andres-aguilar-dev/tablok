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
    menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu},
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
        // macOS convention: closing the window only hides it (the app keeps running and its tabs survive);
        // ⌘Q quits and clicking the Dock icon shows the window again
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (window, event);
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event
                && let Some(window) = app.get_webview_window("main")
            {
                let _ = window.show();
                let _ = window.set_focus();
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

/// macOS menu bar. Like the default one, except:
/// - Tablok › Settings… (⌘,) opens the same dialog as the sidebar's gear button
/// - File › Close Tab (⌘W) closes the active tab instead of the window (⌘W would otherwise quit a one-window app)
/// - Window › Close Window is ⇧⌘W and only hides the window (see `on_window_event`); ⌘Q quits
#[cfg(target_os = "macos")]
fn install_app_menu(app: &tauri::AppHandle) -> tauri::Result<()> {
    const SETTINGS_ID: &str = "settings";
    const CLOSE_TAB_ID: &str = "close-tab";
    const NEW_QUERY_ID: &str = "new-query";
    const CLOSE_WINDOW_ID: &str = "close-window";
    let info = app.package_info();
    let about = AboutMetadata {
        name: Some(info.name.clone()),
        version: Some(info.version.to_string()),
        ..Default::default()
    };
    let separator = || PredefinedMenuItem::separator(app);

    let app_menu = Submenu::with_items(
        app,
        info.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about))?,
            &separator()?,
            &MenuItem::with_id(app, SETTINGS_ID, "Settings…", true, Some("CmdOrCtrl+,"))?,
            &separator()?,
            &PredefinedMenuItem::services(app, None)?,
            &separator()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &separator()?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, NEW_QUERY_ID, "New Query", true, Some("CmdOrCtrl+T"))?,
            &separator()?,
            &MenuItem::with_id(app, CLOSE_TAB_ID, "Close Tab", true, Some("CmdOrCtrl+W"))?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &separator()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view_menu = Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &separator()?,
            // Not the predefined item: that one takes ⌘W, which here closes the active tab
            &MenuItem::with_id(app, CLOSE_WINDOW_ID, "Close Window", true, Some("CmdOrCtrl+Shift+W"))?,
        ],
    )?;
    let menu = Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu])?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let id = event.id();
        if id == SETTINGS_ID {
            let _ = app.emit("open-settings", ());
        } else if id == CLOSE_TAB_ID {
            let _ = app.emit("close-tab", ());
        } else if id == NEW_QUERY_ID {
            let _ = app.emit("new-query", ());
        } else if id == CLOSE_WINDOW_ID
            && let Some(window) = app.get_webview_window("main")
        {
            let _ = window.hide();
        }
    });
    Ok(())
}
