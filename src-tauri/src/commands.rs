//! Tauri-Befehle fürs Frontend: dünne Schicht über `db`, Fehler gehen als Text zurück.

use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

use crate::db::{self, folders, images, models::*, tags};
use crate::imaging;
use crate::location::{self, DbLocation, Location};

/// Zustand der Anwendung: thread-safe Datenbankverbindung
pub struct DbState(pub Mutex<Connection>);

/// Speicherort der Datenbank; immer nach `DbState` sperren
pub struct LocationState(pub Mutex<Location>);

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

/// Tag-Suche: Ordner mit allen Tags aus `tags`, höchste Summe ihrer Gewichte zuerst,
/// ab `offset` höchstens `limit`
#[tauri::command]
pub fn search_folders(
    state: State<DbState>,
    tags: Vec<String>,
    offset: i64,
    limit: i64,
) -> Result<TaggedFolders, String> {
    with_db(&state, |conn| folders::with_all_tags(conn, &tags, offset, limit))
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

/// Reihenfolge der Ordner in der Künstler-Galerie speichern (`titles` in neuer Reihenfolge)
#[tauri::command]
pub fn reorder_artist_folders(state: State<DbState>, artist: String, titles: Vec<String>) -> Result<(), String> {
    with_db(&state, |conn| folders::reorder_artist(conn, &artist, &titles))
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

/// Event mit dem Fortschritt von Export und Import (`TransferProgress`)
const TRANSFER_PROGRESS_EVENT: &str = "db-transfer-progress";

/// Läuft gerade ein Export, Import oder Umzug? Gleichzeitig würden sie sich die Datei streitig machen.
static TRANSFER_RUNNING: AtomicBool = AtomicBool::new(false);

/// Belegt `TRANSFER_RUNNING` bis zum Ende des Befehls, auch bei Fehlern
struct TransferGuard;

impl TransferGuard {
    fn acquire() -> Result<Self, String> {
        if TRANSFER_RUNNING.swap(true, Ordering::SeqCst) {
            Err("Es läuft bereits ein Export, Import oder Umzug der Datenbank.".into())
        } else {
            Ok(TransferGuard)
        }
    }
}

impl Drop for TransferGuard {
    fn drop(&mut self) {
        TRANSFER_RUNNING.store(false, Ordering::SeqCst);
    }
}

/// Pfad der laufenden Datenbank (Sperre nur kurz zum Auslesen)
fn database_path(state: &DbState) -> Result<PathBuf, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.path()
        .map(PathBuf::from)
        .ok_or_else(|| "Speicherort der Datenbank unbekannt".into())
}

/// Gesamten Inhalt als eigenständige Datei nach `path` exportieren; liefert deren Größe in Byte.
/// Liest über eine eigene Verbindung, die App bleibt währenddessen benutzbar.
#[tauri::command(async)]
pub fn export_database(app: AppHandle, state: State<'_, DbState>, path: String) -> Result<u64, String> {
    let _guard = TransferGuard::acquire()?;
    let db_path = database_path(&state)?;
    db::export(&db_path, Path::new(&path), |p| {
        let _ = app.emit(TRANSFER_PROGRESS_EVENT, p);
    })
}

/// Datenbank vollständig durch die Datei an `path` ersetzen (Export von einem anderen Gerät).
/// Kopieren und Prüfen laufen ohne Sperre; gesperrt ist die App nur beim Austausch der Datei.
#[tauri::command(async)]
pub fn import_database(app: AppHandle, state: State<'_, DbState>, path: String) -> Result<(), String> {
    let _guard = TransferGuard::acquire()?;
    let db_path = database_path(&state)?;
    let incoming = db::prepare_import(&db_path, Path::new(&path), |p| {
        let _ = app.emit(TRANSFER_PROGRESS_EVENT, p);
    })?;
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    db::replace(&mut conn, &incoming)
}

/// Speicherort der Datenbank und ob das Frontend beim Start danach fragen muss
#[tauri::command]
pub fn get_db_location(state: State<DbState>, location: State<LocationState>) -> Result<DbLocation, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let location = location.0.lock().map_err(|e| e.to_string())?;
    location::describe(&conn, &location)
}

/// Datenbank in den Ordner `dir` legen (ohne `dir` ins App-Datenverzeichnis), solange sie leer
/// ist; eine dort vorhandene Datenbank der App wird übernommen
#[tauri::command(async)]
pub fn set_db_location(
    state: State<'_, DbState>,
    location: State<'_, LocationState>,
    dir: Option<String>,
) -> Result<DbLocation, String> {
    let _guard = TransferGuard::acquire()?;
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut location = location.0.lock().map_err(|e| e.to_string())?;
    location::choose(&mut conn, &mut location, dir.as_deref().map(Path::new))?;
    location::describe(&conn, &location)
}

/// Zur vorhandenen Datenbank `path` (eine `app.db`) wechseln; die bisherige bleibt erhalten.
/// Die Wahl gilt auch für die nächsten Starts.
#[tauri::command(async)]
pub fn switch_database(
    state: State<'_, DbState>,
    location: State<'_, LocationState>,
    path: String,
) -> Result<DbLocation, String> {
    let _guard = TransferGuard::acquire()?;
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut location = location.0.lock().map_err(|e| e.to_string())?;
    location::switch(&mut conn, &mut location, Path::new(&path))?;
    location::describe(&conn, &location)
}

/// Datenbank samt Inhalt in den Ordner `dir` verschieben (ohne `dir` ins App-Datenverzeichnis);
/// am alten Ort wird sie danach gelöscht. Meldet beim Kopieren auf ein anderes Laufwerk den
/// Fortschritt wie der Export.
#[tauri::command(async)]
pub fn move_database(
    app: AppHandle,
    state: State<'_, DbState>,
    location: State<'_, LocationState>,
    dir: Option<String>,
) -> Result<DbLocation, String> {
    let _guard = TransferGuard::acquire()?;
    location::relocate(&state.0, &location.0, dir.as_deref().map(Path::new), |p| {
        let _ = app.emit(TRANSFER_PROGRESS_EVENT, p);
    })?;
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let location = location.0.lock().map_err(|e| e.to_string())?;
    location::describe(&conn, &location)
}
