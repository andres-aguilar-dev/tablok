mod appdb;
mod commands;
mod config;
mod db;
mod diagrams;
mod error;
mod export;
mod i18n;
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
            commands::table_sizes,
            commands::table_storage,
            commands::schema_graph,
            commands::run_query,
            commands::cancel_query,
            commands::apply_changes,
            commands::close_tab,
            commands::export_result,
            commands::pick_sqlite_file,
            commands::pick_certificate_file,
            commands::list_history,
            commands::clear_history,
            commands::delete_history_entry,
            commands::list_saved_queries,
            commands::save_query,
            commands::rename_saved_query,
            commands::delete_saved_query,
            commands::export_sql,
            commands::export_svg,
            commands::get_diagram,
            commands::save_diagram,
            commands::delete_diagram,
            commands::set_language,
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

#[cfg(target_os = "macos")]
const SETTINGS_ID: &str = "settings";
#[cfg(target_os = "macos")]
const CLOSE_TAB_ID: &str = "close-tab";
#[cfg(target_os = "macos")]
const NEW_QUERY_ID: &str = "new-query";
#[cfg(target_os = "macos")]
const CLOSE_WINDOW_ID: &str = "close-window";
/// View › Zoom In / Zoom Out / Actual Size, with the zoom step the frontend applies (+1 / -1 / 0)
#[cfg(target_os = "macos")]
const ZOOM_IDS: [(&str, i8); 3] = [("zoom-in", 1), ("zoom-out", -1), ("zoom-reset", 0)];

/// Installs the macOS menu bar and handles its custom items. `set_language` rebuilds the menu in
/// another language; the handler stays (it's registered once).
#[cfg(target_os = "macos")]
fn install_app_menu(app: &tauri::AppHandle) -> tauri::Result<()> {
    app.set_menu(build_app_menu(app)?)?;
    app.on_menu_event(|app, event| {
        let id = event.id();
        if id == SETTINGS_ID {
            let _ = app.emit("open-settings", ());
        } else if id == CLOSE_TAB_ID {
            let _ = app.emit("close-tab", ());
        } else if id == NEW_QUERY_ID {
            let _ = app.emit("new-query", ());
        } else if let Some((_, step)) = ZOOM_IDS.iter().find(|(zoom_id, _)| id == *zoom_id) {
            let _ = app.emit("zoom", *step);
        } else if id == CLOSE_WINDOW_ID
            && let Some(window) = app.get_webview_window("main")
        {
            let _ = window.hide();
        }
    });
    Ok(())
}

/// macOS menu bar, in the current language. Like the default one, except:
/// - Tablok › Settings… (⌘,) opens the same dialog as the sidebar's gear button
/// - File › Close Tab (⌘W) closes the active tab instead of the window (⌘W would otherwise quit a one-window app)
/// - Window › Close Window is ⇧⌘W and only hides the window (see `on_window_event`); ⌘Q quits
///
/// The predefined items have English titles of their own: in Spanish they get theirs here.
#[cfg(target_os = "macos")]
pub(crate) fn build_app_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use i18n::{Language, tr};
    let spanish = i18n::current() == Language::Spanish;
    // Title of a predefined item: its own in English, this one in Spanish
    let es = |text: &'static str| spanish.then_some(text);
    let info = app.package_info();
    let name = info.name.clone();
    let about = AboutMetadata {
        name: Some(name.clone()),
        version: Some(info.version.to_string()),
        ..Default::default()
    };
    let separator = || PredefinedMenuItem::separator(app);
    let about_text = format!("Acerca de {name}");
    let hide_text = format!("Ocultar {name}");
    let quit_text = format!("Salir de {name}");

    let app_menu = Submenu::with_items(
        app,
        name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, spanish.then_some(about_text.as_str()), Some(about))?,
            &separator()?,
            &MenuItem::with_id(app, SETTINGS_ID, tr("Settings…", "Ajustes…"), true, Some("CmdOrCtrl+,"))?,
            &separator()?,
            &PredefinedMenuItem::services(app, es("Servicios"))?,
            &separator()?,
            &PredefinedMenuItem::hide(app, spanish.then_some(hide_text.as_str()))?,
            &PredefinedMenuItem::hide_others(app, es("Ocultar otros"))?,
            &PredefinedMenuItem::show_all(app, es("Mostrar todo"))?,
            &separator()?,
            &PredefinedMenuItem::quit(app, spanish.then_some(quit_text.as_str()))?,
        ],
    )?;
    let file_menu = Submenu::with_items(
        app,
        tr("File", "Archivo"),
        true,
        &[
            &MenuItem::with_id(
                app,
                NEW_QUERY_ID,
                tr("New Query", "Nueva consulta"),
                true,
                Some("CmdOrCtrl+T"),
            )?,
            &separator()?,
            &MenuItem::with_id(
                app,
                CLOSE_TAB_ID,
                tr("Close Tab", "Cerrar pestaña"),
                true,
                Some("CmdOrCtrl+W"),
            )?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        tr("Edit", "Edición"),
        true,
        &[
            &PredefinedMenuItem::undo(app, es("Deshacer"))?,
            &PredefinedMenuItem::redo(app, es("Rehacer"))?,
            &separator()?,
            &PredefinedMenuItem::cut(app, es("Cortar"))?,
            &PredefinedMenuItem::copy(app, es("Copiar"))?,
            &PredefinedMenuItem::paste(app, es("Pegar"))?,
            &PredefinedMenuItem::select_all(app, es("Seleccionar todo"))?,
        ],
    )?;
    let view_menu = Submenu::with_items(
        app,
        tr("View", "Visualización"),
        true,
        &[
            // Same steps as ⌘+ / ⌘− / ⌘0 in the window (the frontend handles them, so they also work without the menu)
            &MenuItem::with_id(
                app,
                ZOOM_IDS[2].0,
                tr("Actual Size", "Tamaño real"),
                true,
                Some("CmdOrCtrl+0"),
            )?,
            &MenuItem::with_id(app, ZOOM_IDS[0].0, tr("Zoom In", "Acercar"), true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, ZOOM_IDS[1].0, tr("Zoom Out", "Alejar"), true, Some("CmdOrCtrl+-"))?,
            &separator()?,
            &PredefinedMenuItem::fullscreen(app, es("Pantalla completa"))?,
        ],
    )?;
    let window_menu = Submenu::with_items(
        app,
        tr("Window", "Ventana"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, es("Minimizar"))?,
            &PredefinedMenuItem::maximize(app, es("Zoom"))?,
            &separator()?,
            // Not the predefined item: that one takes ⌘W, which here closes the active tab
            &MenuItem::with_id(
                app,
                CLOSE_WINDOW_ID,
                tr("Close Window", "Cerrar ventana"),
                true,
                Some("CmdOrCtrl+Shift+W"),
            )?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu])
}
