//! Speicherort der Datenbank. Standard ist das App-Datenverzeichnis; beim ersten Start lässt sich
//! ein anderer Ordner wählen (z. B. ein Laufwerk mit mehr Platz), später zieht die Datenbank samt
//! Inhalt um. Die Wahl steht in `location.json` im App-Datenverzeichnis, das es immer gibt.

use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::db::models::TransferProgress;
use crate::{db, disk};

/// Name der Datenbankdatei, im App-Datenverzeichnis wie im gewählten Ordner
pub const DB_FILE: &str = "app.db";

const SETTINGS_FILE: &str = "location.json";

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    /// Gewählter Ordner; `None` = App-Datenverzeichnis
    database_dir: Option<PathBuf>,
}

/// Stand des Speicherorts seit dem Start
pub struct Location {
    /// App-Datenverzeichnis: Standardordner der Datenbank und Ablage der Einstellung
    pub app_dir: PathBuf,
    /// Der Speicherort wurde schon festgelegt (sonst fragt das Frontend bei leerer Datenbank)
    pub chosen: bool,
    /// Gewählter Ordner, der beim Start nicht erreichbar war; bis zur neuen Wahl läuft die App
    /// mit der Datenbank im App-Datenverzeichnis
    pub unavailable: Option<PathBuf>,
}

/// Speicherort fürs Frontend
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbLocation {
    /// Datei der laufenden Datenbank
    pub path: String,
    /// Ordner der laufenden Datenbank
    pub dir: String,
    /// App-Datenverzeichnis
    pub default_dir: String,
    pub chosen: bool,
    /// Keine Ordner und keine eigenen Tags
    pub is_empty: bool,
    /// Größe der Datenbankdatei in Byte
    pub file_size: u64,
    /// Gewählter Ordner, der beim Start nicht erreichbar war
    pub unavailable: Option<String>,
}

/// Datenbank am gespeicherten Speicherort öffnen. Ist der gewählte Ordner nicht erreichbar
/// (z. B. externes Laufwerk nicht angeschlossen), stattdessen die im App-Datenverzeichnis;
/// `Location::unavailable` sagt dem Frontend dann, dass es nachfragen muss.
pub fn open_at_start(app_dir: &Path) -> rusqlite::Result<(Connection, Location)> {
    let settings = load(app_dir);
    let mut location = Location {
        app_dir: app_dir.to_path_buf(),
        chosen: settings.is_some(),
        unavailable: None,
    };
    if let Some(dir) = settings.and_then(|s| s.database_dir) {
        match open_existing(&dir) {
            Ok(conn) => return Ok((conn, location)),
            Err(e) => {
                log::warn!("Datenbank in {} nicht erreichbar: {e}", dir.display());
                location.unavailable = Some(dir);
            }
        }
    }
    Ok((db::open(&app_dir.join(DB_FILE))?, location))
}

/// Datenbank in den Ordner `dir` legen (`None` = App-Datenverzeichnis) und die Wahl speichern.
/// Nur solange die laufende Datenbank leer ist: sie wird danach gelöscht, statt Inhalte zu
/// verschieben. Liegt im Ordner schon eine Datenbank der App, wird diese übernommen.
pub fn choose(conn: &mut Connection, location: &mut Location, dir: Option<&Path>) -> Result<(), String> {
    let current = PathBuf::from(conn.path().ok_or("Speicherort der Datenbank unbekannt")?);
    let target_dir = dir.unwrap_or(&location.app_dir);
    let target = target_dir.join(DB_FILE);

    let new_conn = if db::is_same_file(&current, &target) {
        None
    } else {
        if !db::is_empty(conn).map_err(|e| e.to_string())? {
            return Err("Der Speicherort lässt sich nur wählen, solange die Datenbank leer ist.".into());
        }
        disk::check_database_dir(target_dir)?;
        if target.exists() {
            db::check_existing(&target)?;
        }
        let new_conn = db::open(&target)
            .map_err(|e| format!("Die Datenbank konnte dort nicht angelegt werden: {e}"))?;
        Some(new_conn)
    };

    // Erst speichern, dann wechseln: schlägt das Speichern fehl, bleibt alles beim Alten
    let custom = dir.filter(|d| !same_dir(d, &location.app_dir));
    save(&location.app_dir, custom)?;

    if let Some(new_conn) = new_conn {
        let old = std::mem::replace(conn, new_conn);
        if old.close().is_ok() {
            let _ = db::remove_files(&current);
        }
    }
    location.chosen = true;
    location.unavailable = None;
    Ok(())
}

/// Zur vorhandenen Datenbank `file` wechseln und die Wahl speichern, damit sie auch beim nächsten
/// Start verwendet wird. Die bisherige Datenbank bleibt unverändert an ihrem Ort liegen und lässt
/// sich später auf demselben Weg wieder einbinden.
pub fn switch(conn: &mut Connection, location: &mut Location, file: &Path) -> Result<(), String> {
    let current = PathBuf::from(conn.path().ok_or("Speicherort der Datenbank unbekannt")?);
    if file.file_name().is_none_or(|name| name != DB_FILE) {
        return Err(format!("Bitte die Datenbankdatei der App wählen ({DB_FILE})."));
    }
    if !file.is_file() {
        return Err(format!("{} nicht gefunden.", file.display()));
    }
    if db::is_same_file(&current, file) {
        return Err("Diese Datenbank ist bereits aktiv.".into());
    }
    let dir = file.parent().ok_or("Ordner der Datenbank unbekannt")?;
    disk::check_database_dir(dir)?;
    db::check_existing(file)?;
    let new_conn =
        db::open(file).map_err(|e| format!("Die Datenbank konnte nicht geöffnet werden: {e}"))?;

    // Erst speichern, dann wechseln: schlägt das Speichern fehl, bleibt alles beim Alten
    let custom = Some(dir).filter(|d| !same_dir(d, &location.app_dir));
    save(&location.app_dir, custom)?;

    // Die bisherige Datenbank nur schließen, nicht löschen
    let old = std::mem::replace(conn, new_conn);
    if let Err((_, e)) = old.close() {
        log::warn!("Bisherige Datenbank {} nicht sauber geschlossen: {e}", current.display());
    }
    location.chosen = true;
    location.unavailable = None;
    Ok(())
}

/// Datenbank samt Inhalt in den Ordner `dir` verschieben (`None` = App-Datenverzeichnis) und die
/// Wahl speichern; am alten Ort wird sie danach gelöscht. Auf demselben Laufwerk wird nur
/// umbenannt, sonst mit Fortschritt kopiert und geprüft. Die App bleibt dabei lesbar, gesperrt
/// ist sie nur beim Umschalten; hat währenddessen jemand geschrieben, wird abgebrochen.
pub fn relocate(
    db_state: &Mutex<Connection>,
    location: &Mutex<Location>,
    dir: Option<&Path>,
    progress: impl FnMut(TransferProgress),
) -> Result<(), String> {
    let current = {
        let conn = db_state.lock().map_err(|e| e.to_string())?;
        PathBuf::from(conn.path().ok_or("Speicherort der Datenbank unbekannt")?)
    };
    let app_dir = location.lock().map_err(|e| e.to_string())?.app_dir.clone();
    let target_dir = dir.unwrap_or(&app_dir);
    let target = target_dir.join(DB_FILE);
    let current_dir = current.parent().unwrap_or(&app_dir);

    if same_dir(current_dir, target_dir) {
        return Err("Die Datenbank liegt bereits in diesem Ordner.".into());
    }
    disk::check_database_dir(target_dir)?;
    if target.exists() {
        return Err(format!(
            "Im Ordner liegt bereits eine Datenbank ({DB_FILE}). Bitte einen anderen Ordner wählen \
             oder die Datei vorher entfernen."
        ));
    }
    let custom = dir.filter(|d| !same_dir(d, &app_dir));

    if disk::same_volume(current_dir, target_dir) {
        let mut conn = db_state.lock().map_err(|e| e.to_string())?;
        let mut location = location.lock().map_err(|e| e.to_string())?;
        db::move_file(&mut conn, &target)?;
        if let Err(e) = save(&app_dir, custom) {
            let _ = db::move_file(&mut conn, &current);
            return Err(e);
        }
        location.chosen = true;
        location.unavailable = None;
        return Ok(());
    }

    let copy = db::copy_for_move(&current, &target, progress)?;
    // Ab hier kann niemand mehr schreiben
    let mut conn = db_state.lock().map_err(|e| e.to_string())?;
    let mut location = location.lock().map_err(|e| e.to_string())?;
    let switched = copy.unchanged().and_then(|unchanged| {
        if !unchanged {
            return Err("Während des Kopierens wurde die Datenbank geändert. Bitte erneut versuchen, \
                        ohne nebenbei Bilder zu speichern oder Tags zu bearbeiten."
                .into());
        }
        let new_conn = db::open(&target).map_err(|e| e.to_string())?;
        // Erst speichern, dann umschalten: schlägt das Speichern fehl, bleibt alles beim Alten
        save(&app_dir, custom)?;
        Ok(new_conn)
    });
    let new_conn = match switched {
        Ok(new_conn) => new_conn,
        Err(e) => {
            let _ = db::remove_files(&target);
            return Err(e);
        }
    };

    let old = std::mem::replace(&mut *conn, new_conn);
    if old.close().is_ok() {
        let _ = db::remove_files(&current);
    }
    location.chosen = true;
    location.unavailable = None;
    Ok(())
}

/// Aktueller Stand für das Frontend
pub fn describe(conn: &Connection, location: &Location) -> Result<DbLocation, String> {
    let path = PathBuf::from(conn.path().unwrap_or_default());
    Ok(DbLocation {
        dir: path.parent().unwrap_or(&location.app_dir).display().to_string(),
        path: path.display().to_string(),
        default_dir: location.app_dir.display().to_string(),
        chosen: location.chosen,
        is_empty: db::is_empty(conn).map_err(|e| e.to_string())?,
        file_size: conn
            .query_row(
                "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?,
        unavailable: location.unavailable.as_ref().map(|d| d.display().to_string()),
    })
}

/// Im gespeicherten Ordner muss die Datenbank schon liegen – sonst ist es vermutlich ein anderes
/// Laufwerk unter demselben Buchstaben, und eine neue leere Datenbank würde nur verwirren
fn open_existing(dir: &Path) -> Result<Connection, String> {
    let path = dir.join(DB_FILE);
    if !path.is_file() {
        return Err(format!("{} nicht gefunden", path.display()));
    }
    db::open(&path).map_err(|e| e.to_string())
}

fn same_dir(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Fehlt die Datei oder ist sie unlesbar, gilt der Speicherort als noch nicht gewählt
fn load(app_dir: &Path) -> Option<Settings> {
    let json = fs::read_to_string(app_dir.join(SETTINGS_FILE)).ok()?;
    serde_json::from_str(&json).ok()
}

fn save(app_dir: &Path, database_dir: Option<&Path>) -> Result<(), String> {
    let settings = Settings { database_dir: database_dir.map(Path::to_path_buf) };
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(app_dir.join(SETTINGS_FILE), json)
        .map_err(|e| format!("Der Speicherort konnte nicht gespeichert werden: {e}"))
}
