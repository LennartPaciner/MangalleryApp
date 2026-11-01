//! Tauri-Befehle fürs Frontend: dünne Schicht über `db`, Fehler gehen als Text zurück.

use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri::State;

use crate::db::{self, folders, images, models::*, tags};
use crate::imaging;

/// Zustand der Anwendung: thread-safe Datenbankverbindung
pub struct DbState(pub Mutex<Connection>);

/// Datenbank sperren, `f` ausführen und Fehler als Text ans Frontend geben
fn with_db<T>(
    state: &DbState,
    f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    f(&mut conn).map_err(|e| e.to_string())
}

/// Leere Tag-Namen schon vor der Datenbank ablehnen
fn tag_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        Err("Tag darf nicht leer sein".into())
    } else {
        Ok(name)
    }
}

// ---- Bilder und Ordner ----

/// Alle Bilder eines Ordners (ohne Binärdaten, für Listings)
#[tauri::command]
pub fn get_images(state: State<DbState>, artist: String, title: String) -> Result<Vec<ImageRecord>, String> {
    with_db(&state, |conn| images::folder_images(conn, &artist, &title))
}

/// Bilddatei von `path` einlesen, komprimieren (inkl. Vorschaubild) und in die Datenbank speichern.
/// Der zugehörige Ordner (Künstler + Titel) wird bei Bedarf angelegt.
/// Duplikate werden anhand des SHA-256-Hashes der Originaldatei erkannt.
/// Läuft außerhalb des Haupt-Threads, damit die Oberfläche beim Import nicht hängt.
#[tauri::command(async)]
pub fn save_image(
    state: State<'_, DbState>,
    artist: String,
    title: String,
    file_name: String,
    path: String,
) -> Result<SaveResult, String> {
    let original = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;

    // Hash über die Originaldatei: unabhängig von Encoder-Version und -Einstellungen
    let hash = format!("{:x}", Sha256::digest(&original));
    if let Some(id) = with_db(&state, |conn| images::find_by_hash(conn, &hash))? {
        return Ok(SaveResult { id, is_duplicate: true });
    }

    // Rechenintensiv, daher ohne Datenbanksperre (mehrere Bilder parallel möglich)
    let image = imaging::process(&original).map_err(|e| format!("{path}: {e}"))?;
    with_db(&state, |conn| images::insert(conn, &artist, &title, &file_name, &hash, &image))
}

/// Bilder eines abgebrochenen Speichervorgangs verwerfen (`ids` aus `save_image`, ohne Duplikate).
/// Ein dadurch leerer, neuer Ordner wird mit entfernt. Gibt die Anzahl verworfener Bilder zurück.
#[tauri::command(async)]
pub fn discard_images(
    state: State<'_, DbState>,
    artist: String,
    title: String,
    ids: Vec<i64>,
) -> Result<usize, String> {
    with_db(&state, |conn| images::discard(conn, &artist, &title, &ids))
}

/// Alle Ordner nach Künstler und Titel sortiert, mit Tags, Bildanzahl und Titelbild
#[tauri::command]
pub fn get_folders(state: State<DbState>) -> Result<Vec<FolderSummary>, String> {
    with_db(&state, |conn| folders::all(conn))
}

/// Bis zu `limit` zufällige Ordner mit mindestens einem Tag (Startseite)
#[tauri::command]
pub fn get_random_folders(state: State<DbState>, limit: i64) -> Result<Vec<FolderSummary>, String> {
    with_db(&state, |conn| folders::random(conn, limit))
}

/// Alle Ordner eines Künstlers unabhängig von den Tags, höchstes Gewicht (stärkster Tag) zuerst
#[tauri::command]
pub fn get_artist_folders(state: State<DbState>, artist: String) -> Result<Vec<FolderSummary>, String> {
    with_db(&state, |conn| folders::by_artist(conn, &artist))
}

/// Ordner mit dem Tag `tag` und mindestens `min_weight`, höchstes Gewicht zuerst,
/// ab `offset` höchstens `limit` (Tag-Galerie)
#[tauri::command]
pub fn get_tagged_folders(
    state: State<DbState>,
    tag: String,
    min_weight: i64,
    offset: i64,
    limit: i64,
) -> Result<TaggedFolders, String> {
    with_db(&state, |conn| folders::tagged(conn, &tag, min_weight, offset, limit))
}

/// Ordner in der Tag-Galerie per Drag & Drop verschieben: neues Gewicht und Platz direkt vor
/// dem Ordner `before_artist`/`before_title` (ohne diesen am Ende der Gewichtsstufe)
#[tauri::command]
pub fn move_tagged_folder(
    state: State<DbState>,
    tag: String,
    artist: String,
    title: String,
    weight: i64,
    before_artist: Option<String>,
    before_title: Option<String>,
) -> Result<(), String> {
    let before = before_artist.as_deref().zip(before_title.as_deref());
    with_db(&state, |conn| folders::move_in_tag(conn, &tag, (&artist, &title), weight, before))
}

/// Einen Ordner samt Bildern löschen; andere Titel desselben Künstlers bleiben erhalten.
/// Gibt die Anzahl gelöschter Bilder zurück.
#[tauri::command(async)]
pub fn delete_folder(state: State<'_, DbState>, artist: String, title: String) -> Result<usize, String> {
    with_db(&state, |conn| folders::delete(conn, &artist, &title))
}

// ---- Tags ----

/// Alle vorhandenen Tags alphabetisch, mit Anzahl der zugeordneten Ordner
#[tauri::command]
pub fn get_tags(state: State<DbState>) -> Result<Vec<TagInfo>, String> {
    with_db(&state, |conn| tags::all(conn))
}

/// Ausschnitt der Tags für die Tags-Seite: gefiltert nach Anfangsbuchstabe und/oder Suchtext,
/// ab `offset` und höchstens `limit` Einträge (ohne `limit` alle Treffer)
#[tauri::command]
pub fn get_tags_page(
    state: State<DbState>,
    letter: Option<String>,
    search: Option<String>,
    offset: usize,
    limit: Option<usize>,
) -> Result<TagPage, String> {
    let all = with_db(&state, |conn| tags::all(conn))?;
    Ok(tags::page(all, letter.as_deref(), search.as_deref(), offset, limit))
}

/// Neuen Tag anlegen. Gibt `false` zurück, wenn es ihn bereits gibt (ohne Groß-/Kleinschreibung).
#[tauri::command]
pub fn add_tag(state: State<DbState>, name: String) -> Result<bool, String> {
    let name = tag_name(&name)?;
    with_db(&state, |conn| tags::add(conn, name))
}

/// Tag umbenennen; existiert der neue Name schon, werden beide Tags zusammengeführt
#[tauri::command]
pub fn rename_tag(state: State<DbState>, id: i64, name: String) -> Result<(), String> {
    let name = tag_name(&name)?;
    with_db(&state, |conn| tags::rename(conn, id, name))
}

/// Tag löschen; seine Zuordnungen zu Ordnern entfallen
#[tauri::command]
pub fn delete_tag(state: State<DbState>, id: i64) -> Result<(), String> {
    with_db(&state, |conn| tags::delete(conn, id))
}

/// Tags eines Ordners mit ihrem Gewicht (1–10)
#[tauri::command]
pub fn get_folder_tags(state: State<DbState>, artist: String, title: String) -> Result<Vec<TagWeight>, String> {
    with_db(&state, |conn| tags::of_folder(conn, &artist, &title))
}

/// Angaben neben dem Titelbild: Tags des Ordners (höchstes Gewicht zuerst) mit Ordneranzahl je Tag
/// und die Anzahl der Ordner seines Künstlers
#[tauri::command]
pub fn get_folder_meta(state: State<DbState>, artist: String, title: String) -> Result<FolderMeta, String> {
    with_db(&state, |conn| {
        Ok(FolderMeta {
            tags: tags::named_of_folder(conn, &artist, &title)?,
            artist_folders: folders::count_of_artist(conn, &artist)?,
        })
    })
}

/// Tags eines Ordners durch die angegebenen (vorhandenen) Tags mit Gewicht ersetzen
#[tauri::command]
pub fn set_folder_tags(
    state: State<DbState>,
    artist: String,
    title: String,
    tags: Vec<TagWeight>,
) -> Result<(), String> {
    with_db(&state, |conn| tags::set_for_folder(conn, &artist, &title, &tags))
}

/// Tags einem Ordner zuordnen (unbekannte Tags werden angelegt, vorhandene bleiben)
#[tauri::command]
pub fn add_folder_tags(
    state: State<DbState>,
    artist: String,
    title: String,
    tags: Vec<String>,
) -> Result<(), String> {
    with_db(&state, |conn| tags::add_to_folder(conn, &artist, &title, &tags))
}

// ---- Datenbank als Ganzes ----

/// Speicherort, Dateigröße und Kennzahlen pro Künstler (Titel, Bilder, Speicherbedarf)
#[tauri::command]
pub fn get_db_info(state: State<DbState>) -> Result<DbInfo, String> {
    with_db(&state, |conn| db::info(conn))
}

/// Alle Ordner, Bilder und Tags (bis auf den festen Top-Tag) löschen und die Datei verkleinern
#[tauri::command(async)]
pub fn clear_database(state: State<'_, DbState>) -> Result<(), String> {
    with_db(&state, db::clear)
}
