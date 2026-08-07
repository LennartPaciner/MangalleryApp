mod commands;
mod db;

use commands::DbState;
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // Datenbankpfad im App-Datenverzeichnis
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("Konnte App-Datenverzeichnis nicht ermitteln");
            std::fs::create_dir_all(&app_dir)
                .expect("Konnte App-Datenverzeichnis nicht erstellen");

            let db_path = app_dir.join("app.db");
            let conn = db::open(&db_path).expect("Datenbank konnte nicht geöffnet werden");

            app.manage(DbState(Mutex::new(conn)));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_images,
            commands::get_artists,
            commands::save_image,
            commands::get_image_data,
            commands::delete_image,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
