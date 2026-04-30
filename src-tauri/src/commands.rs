use base64::{engine::general_purpose, Engine as _};
use rusqlite::params;
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri::State;

use crate::db::ImageRecord;

/// Zustand der Anwendung: thread-safe Datenbankverbindung
pub struct DbState(pub Mutex<rusqlite::Connection>);

/// Rückgabewert von save_image
#[derive(serde::Serialize)]
pub struct SaveResult {
    pub id: i64,
    pub is_duplicate: bool,
}

/// Alle gespeicherten Bilder zurückgeben (ohne Binärdaten, für Listings)
#[tauri::command]
pub fn get_images(state: State<DbState>) -> Result<Vec<ImageRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare(
            "SELECT id, file_name, added_at, width, height, file_size, tags \
             FROM images ORDER BY added_at DESC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ImageRecord {
                id: row.get(0)?,
                file_name: row.get(1)?,
                added_at: row.get(2)?,
                width: row.get(3)?,
                height: row.get(4)?,
                file_size: row.get(5)?,
                tags: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

/// Bild als komprimiertes JPEG (base64-kodiert) in die Datenbank speichern.
/// Duplikate werden anhand des SHA-256-Hashes des Bildinhalts erkannt.
#[tauri::command]
pub fn save_image(
    state: State<DbState>,
    file_name: String,
    width: Option<i64>,
    height: Option<i64>,
    file_size: Option<i64>,
    image_data: String,
    tags: Option<String>,
) -> Result<SaveResult, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    let data = general_purpose::STANDARD
        .decode(&image_data)
        .map_err(|e| e.to_string())?;

    // SHA-256-Hash des Bildinhalts berechnen
    let hash = format!("{:x}", Sha256::digest(&data));

    conn.execute(
        "INSERT OR IGNORE INTO images \
         (file_name, width, height, file_size, tags, content_hash, image_data) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![file_name, width, height, file_size, tags, hash, data],
    )
    .map_err(|e| e.to_string())?;

    let changes = conn.changes();
    if changes == 0 {
        // Duplikat: bestehende ID zurückgeben
        let id: i64 = conn
            .query_row(
                "SELECT id FROM images WHERE content_hash = ?1",
                params![hash],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(SaveResult { id, is_duplicate: true })
    } else {
        Ok(SaveResult { id: conn.last_insert_rowid(), is_duplicate: false })
    }
}

/// Binärdaten eines einzelnen Bildes als base64-String zurückgeben
#[tauri::command]
pub fn get_image_data(state: State<DbState>, id: i64) -> Result<String, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    let data: Vec<u8> = conn
        .query_row(
            "SELECT image_data FROM images WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;

    Ok(general_purpose::STANDARD.encode(&data))
}

/// Ein Bild anhand seiner ID löschen
#[tauri::command]
pub fn delete_image(state: State<DbState>, id: i64) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    conn.execute("DELETE FROM images WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;

    Ok(())
}
