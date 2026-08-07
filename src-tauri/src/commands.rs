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
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub id: i64,
    pub is_duplicate: bool,
}

/// Alle gespeicherten Bilder zurückgeben (ohne Binärdaten, für Listings).
/// Optional auf einen Künstler gefiltert.
#[tauri::command]
pub fn get_images(
    state: State<DbState>,
    artist: Option<String>,
) -> Result<Vec<ImageRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare(
            "SELECT id, artist, title, file_name, added_at, width, height, file_size, tags \
             FROM images \
             WHERE ?1 IS NULL OR artist = ?1 \
             ORDER BY artist, title, added_at DESC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![artist], |row| {
            Ok(ImageRecord {
                id: row.get(0)?,
                artist: row.get(1)?,
                title: row.get(2)?,
                file_name: row.get(3)?,
                added_at: row.get(4)?,
                width: row.get(5)?,
                height: row.get(6)?,
                file_size: row.get(7)?,
                tags: row.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

/// Alle vorhandenen Künstler (distinct) alphabetisch zurückgeben
#[tauri::command]
pub fn get_artists(state: State<DbState>) -> Result<Vec<String>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare("SELECT DISTINCT artist FROM folders ORDER BY artist COLLATE NOCASE")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

/// Bild als komprimiertes WebP (base64-kodiert) in die Datenbank speichern.
/// Der zugehörige Ordner (Künstler + Titel) wird bei Bedarf angelegt.
/// Duplikate werden anhand des SHA-256-Hashes des Bildinhalts erkannt.
#[tauri::command]
pub fn save_image(
    state: State<DbState>,
    artist: String,
    title: String,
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
        "INSERT OR IGNORE INTO folders (artist, title) VALUES (?1, ?2)",
        params![artist, title],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT OR IGNORE INTO images \
         (artist, title, file_name, width, height, file_size, tags, content_hash, image_data) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![artist, title, file_name, width, height, file_size, tags, hash, data],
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
