use rusqlite::params;
use std::sync::Mutex;
use tauri::State;

use crate::db::ImageRecord;

/// Zustand der Anwendung: thread-safe Datenbankverbindung
pub struct DbState(pub Mutex<rusqlite::Connection>);

/// Alle gespeicherten Bilder zurückgeben
#[tauri::command]
pub fn get_images(state: State<DbState>) -> Result<Vec<ImageRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare("SELECT id, file_path, file_name, added_at, tags FROM images ORDER BY added_at DESC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ImageRecord {
                id: row.get(0)?,
                file_path: row.get(1)?,
                file_name: row.get(2)?,
                added_at: row.get(3)?,
                tags: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

/// Ein neues Bild eintragen
#[tauri::command]
pub fn add_image(
    state: State<DbState>,
    file_path: String,
    file_name: String,
    tags: Option<String>,
) -> Result<i64, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT OR IGNORE INTO images (file_path, file_name, tags) VALUES (?1, ?2, ?3)",
        params![file_path, file_name, tags],
    )
    .map_err(|e| e.to_string())?;

    Ok(conn.last_insert_rowid())
}

/// Ein Bild anhand seiner ID löschen
#[tauri::command]
pub fn delete_image(state: State<DbState>, id: i64) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    conn.execute("DELETE FROM images WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;

    Ok(())
}
