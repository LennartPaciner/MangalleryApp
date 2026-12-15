mod commands;
mod db;
mod disk;
mod imaging;
mod location;

use commands::{DbState, LocationState};
use std::sync::Mutex;
use tauri::http::{header, Response};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // Gespeicherte Bilder direkt per URL: img://localhost/<hash> (Vollbild), ...?thumb (Vorschau).
        // So lädt die WebView nur sichtbare Bilder und cached sie selbst.
        .register_asynchronous_uri_scheme_protocol("img", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let hash = request.uri().path().trim_start_matches('/').to_string();
            let thumb = request.uri().query() == Some("thumb");

            tauri::async_runtime::spawn_blocking(move || {
                let state = app.state::<DbState>();
                let image = state
                    .0
                    .lock()
                    .ok()
                    .and_then(|conn| db::images::load(&conn, &hash, thumb).ok().flatten());

                let response = match image {
                    // Inhalt ist über den Hash adressiert und ändert sich nie
                    Some((mime, data)) => Response::builder()
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::CACHE_CONTROL, "max-age=31536000, immutable")
                        .body(data),
                    None => Response::builder().status(404).body(Vec::new()),
                };
                responder.respond(response.expect("Ungültige Antwort"));
            });
        })
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // Im App-Datenverzeichnis liegen die Wahl des Speicherorts und standardmäßig die Datenbank
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("Konnte App-Datenverzeichnis nicht ermitteln");
            std::fs::create_dir_all(&app_dir)
                .expect("Konnte App-Datenverzeichnis nicht erstellen");

            let (conn, location) =
                location::open_at_start(&app_dir).expect("Datenbank konnte nicht geöffnet werden");

            app.manage(DbState(Mutex::new(conn)));
            app.manage(LocationState(Mutex::new(location)));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_images,
            commands::get_folders,
            commands::get_tagged_folders,
            commands::get_random_folders,
            commands::get_artist_folders,
            commands::search_folders,
            commands::move_tagged_folder,
            commands::reorder_artist_folders,
            commands::get_manga_works,
            commands::set_manga_weight,
            commands::move_manga,
            commands::get_manga_chapters,
            commands::get_chapter_images,
            commands::set_chapter_progress,
            commands::reset_chapter_progress,
            commands::reset_work_progress,
            commands::mark_work_read,
            commands::delete_chapter,
            commands::scan_manga_folder,
            commands::save_manga_page,
            commands::get_tags,
            commands::get_tags_page,
            commands::add_tag,
            commands::rename_tag,
            commands::delete_tag,
            commands::add_folder_tags,
            commands::get_folder_tags,
            commands::get_folder_meta,
            commands::set_folder_tags,
            commands::save_image,
            commands::discard_images,
            commands::replace_folder_images,
            commands::delete_folder,
            commands::get_db_info,
            commands::clear_database,
            commands::export_database,
            commands::import_database,
            commands::get_db_location,
            commands::set_db_location,
            commands::move_database,
            commands::switch_database,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
