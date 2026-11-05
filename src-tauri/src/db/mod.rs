//! Lokale SQLite-Datenbank: Öffnen und Wartung der Datei; Abfragen liegen in den Untermodulen.

pub mod folders;
pub mod images;
pub mod manga;
pub mod models;
mod schema;
pub mod tags;

use rusqlite::backup::{Backup, StepResult};
use rusqlite::{params, Connection, OpenFlags, Result};
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use crate::disk;
use models::{ArtistStats, DbInfo, TransferPhase, TransferProgress};

/// Seiten pro Schritt beim Export (bei 16 KiB je Seite 16 MiB) – danach wird Fortschritt gemeldet
const EXPORT_STEP_PAGES: i32 = 1024;

/// Blockgröße beim Kopieren der Importdatei – danach wird Fortschritt gemeldet
const COPY_CHUNK_BYTES: usize = 8 * 1024 * 1024;

/// Gewicht einer Tag-Zuordnung, wenn keins angegeben ist (Skala 1–10)
const DEFAULT_TAG_WEIGHT: i64 = 5;

/// Fester Tag für die Top-Galerien: wird beim Start angelegt, ist nicht lösch- oder umbenennbar
/// und als einziger Tag auf eine Höchstzahl an Ordnern begrenzt
const TOP_TAG: &str = "top1000";
const TOP_TAG_LIMIT: i64 = 1000;

/// Öffnet die SQLite-Datenbank an `db_path` und bringt das Schema auf den aktuellen Stand
pub fn open(db_path: &Path) -> Result<Connection> {
    let conn = Connection::open(db_path)?;
    schema::migrate(&conn)?;

    // Top-Tag gibt es immer, auch direkt nach dem ersten Start
    conn.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", params![TOP_TAG])?;

    // WAL: schnellere Schreibvorgänge beim Import, Lesen parallel zum Schreiben
    conn.pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))?;
    // Seiten-Cache 64 MiB (Standard 2 MiB): hält bei großen Datenbanken Indizes und viele
    // Vorschaubilder im Speicher, statt sie beim Blättern immer wieder vom Laufwerk zu lesen
    conn.execute_batch(
        "
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA cache_size = -65536;
        ",
    )?;
    incremental_vacuum(&conn)?;

    Ok(conn)
}

/// Speicherort, Dateigröße und Kennzahlen pro Künstler (Titel, Bilder, Speicherbedarf)
pub fn info(conn: &Connection) -> Result<DbInfo> {
    let file_size = conn.query_row(
        "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()",
        [],
        |row| row.get(0),
    )?;

    let artists = conn
        .prepare(
            "SELECT f.artist, COUNT(DISTINCT f.title), COUNT(i.id), COALESCE(SUM(i.file_size), 0) \
             FROM folders f \
             LEFT JOIN images i ON i.artist = f.artist AND i.title = f.title \
             GROUP BY f.artist \
             ORDER BY f.artist COLLATE NOCASE",
        )?
        .query_map([], |row| {
            Ok(ArtistStats {
                artist: row.get(0)?,
                title_count: row.get(1)?,
                image_count: row.get(2)?,
                data_size: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>>>()?;

    Ok(DbInfo {
        path: conn.path().unwrap_or_default().to_string(),
        file_size,
        artists,
    })
}

/// Alle Ordner, Bilder und Tags (bis auf den festen Top-Tag) löschen und die Datei
/// auf ihre Mindestgröße verkleinern
pub fn clear(conn: &mut Connection) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute_batch(
        "
        DELETE FROM image_data;
        DELETE FROM images;
        DELETE FROM chapter_reads;
        DELETE FROM chapters;
        DELETE FROM folder_tags;
        DELETE FROM folders;
        ",
    )?;
    tx.execute("DELETE FROM tags WHERE name <> ?1", params![TOP_TAG])?;
    tx.commit()?;

    incremental_vacuum(conn)
}

// ---- Export und Import (Umzug auf ein anderes Gerät) ----

/// Schreibt den Stand der Datenbank an `db_path` in die eigenständige Datei `target` (ohne
/// WAL-Nebendateien, daher direkt auf ein anderes Gerät übertragbar) und meldet dabei laufend
/// den Fortschritt. Liest über eine eigene Verbindung, die App bleibt währenddessen benutzbar.
/// Eine vorhandene Datei wird ersetzt, das hat der Speichern-Dialog bereits bestätigt.
/// Liefert die Größe der exportierten Datei in Byte.
pub fn export(
    db_path: &Path,
    target: &Path,
    mut progress: impl FnMut(TransferProgress),
) -> std::result::Result<u64, String> {
    copy_snapshot(db_path, target, &mut progress)?;
    fs::metadata(target).map(|m| m.len()).map_err(|e| e.to_string())
}

/// Kopie einer Momentaufnahme der Datenbank; hält die Lesetransaktion bis `unchanged`
pub struct SnapshotCopy {
    src: Connection,
    data_version: i64,
}

impl SnapshotCopy {
    /// Niemand hat seit Beginn der Kopie in die Datenbank geschrieben. Aussagekräftig nur,
    /// solange danach niemand mehr schreiben kann (Verbindung der App gesperrt).
    pub fn unchanged(self) -> std::result::Result<bool, String> {
        // Erst die Momentaufnahme beenden, sonst sieht die Verbindung spätere Änderungen nicht
        self.src.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        let data_version: i64 = self
            .src
            .query_row("PRAGMA data_version", [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        Ok(data_version == self.data_version)
    }
}

/// Schreibt eine Momentaufnahme der Datenbank an `db_path` als eigenständige Datei nach `target`
/// (für Export und Umzug); bei Fehlern wird `target` wieder entfernt
fn copy_snapshot(
    db_path: &Path,
    target: &Path,
    progress: &mut impl FnMut(TransferProgress),
) -> std::result::Result<SnapshotCopy, String> {
    if is_same_file(db_path, target) {
        return Err("Die laufende Datenbank kann nicht überschrieben werden.".into());
    }
    let src = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    // Ändert sich, sobald eine andere Verbindung schreibt (Vergleich in `unchanged`)
    let data_version: i64 = src
        .query_row("PRAGMA data_version", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    // Lesetransaktion über den ganzen Export: feste Momentaufnahme, Änderungen der App
    // landen im WAL und starten die Kopie nicht neu
    src.execute_batch("BEGIN").map_err(|e| e.to_string())?;
    let size: u64 = src
        .query_row(
            "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;

    let target_dir = target.parent().unwrap_or(Path::new("."));
    disk::check_room(target_dir, size)?;
    remove_if_exists(target).map_err(|e| format!("Vorhandene Datei konnte nicht ersetzt werden: {e}"))?;

    let mut dest = Connection::open(target).map_err(|e| e.to_string())?;
    let written = copy_pages(&src, &mut dest, progress).and_then(|()| {
        // Kopf der Kopie stammt aus der WAL-Datenbank; als gewöhnliche Einzeldatei ablegen
        dest.pragma_update(None, "journal_mode", "DELETE")
            .map_err(|e| e.to_string())
    });
    let closed = dest.close().map_err(|(_, e)| e.to_string());
    if let Err(e) = written.and(closed) {
        let _ = fs::remove_file(target);
        return Err(e);
    }
    Ok(SnapshotCopy { src, data_version })
}

/// Datenbank an `db_path` nach `target` auf ein anderes Laufwerk kopieren und die Kopie prüfen,
/// während die App weiterläuft. `target` entsteht erst am Ende (vorher `….moving`), eine
/// abgebrochene Kopie sieht also nie wie eine Datenbank aus. Danach unter Sperre
/// `SnapshotCopy::unchanged` prüfen und auf die Kopie umschalten.
pub fn copy_for_move(
    db_path: &Path,
    target: &Path,
    mut progress: impl FnMut(TransferProgress),
) -> std::result::Result<SnapshotCopy, String> {
    let moving = with_suffix(target, ".moving");
    let copied = copy_snapshot(db_path, &moving, &mut progress).and_then(|copy| {
        progress(TransferProgress { phase: TransferPhase::Check, done: 0, total: 0 });
        check_import(&moving)?;
        fs::rename(&moving, target).map_err(|e| e.to_string())?;
        Ok(copy)
    });
    if copied.is_err() {
        let _ = remove_if_exists(&moving);
    }
    copied
}

/// Datenbankdatei auf demselben Laufwerk nach `target` verschieben (nur umbenennen, daher sofort
/// fertig) und dort wieder öffnen. Schlägt etwas fehl, bleibt sie am bisherigen Ort.
pub fn move_file(conn: &mut Connection, target: &Path) -> std::result::Result<(), String> {
    let db_path = PathBuf::from(conn.path().ok_or("Speicherort der Datenbank unbekannt")?);
    // WAL vollständig in die Datei übertragen, damit nach dem Schließen nur diese bleibt
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
        .map_err(|e| e.to_string())?;
    close(conn)?;

    let moved = remove_wal_files(&db_path)
        .and_then(|()| fs::rename(&db_path, target))
        .map_err(|e| e.to_string());
    match moved.and_then(|()| open(target).map_err(|e| e.to_string())) {
        Ok(new_conn) => {
            *conn = new_conn;
            Ok(())
        }
        Err(e) => {
            if !db_path.exists() {
                fs::rename(target, &db_path).map_err(|e| e.to_string())?;
            }
            *conn = open(&db_path).map_err(|e| e.to_string())?;
            Err(format!("Verschieben fehlgeschlagen, die Datenbank bleibt am bisherigen Ort: {e}"))
        }
    }
}

/// Verbindung schließen und durch eine leere im Speicher ersetzen, damit die Datei frei wird;
/// schlägt das fehl, bleibt die bisherige Verbindung
fn close(conn: &mut Connection) -> std::result::Result<(), String> {
    let placeholder = Connection::open_in_memory().map_err(|e| e.to_string())?;
    std::mem::replace(conn, placeholder).close().map_err(|(old, e)| {
        *conn = old;
        e.to_string()
    })
}

/// Kopiert die Datenbank seitenweise über die Backup-API und meldet nach jedem Schritt,
/// wie viele Byte bereits geschrieben sind
fn copy_pages(
    src: &Connection,
    dest: &mut Connection,
    progress: &mut impl FnMut(TransferProgress),
) -> std::result::Result<(), String> {
    let page_size: u64 = src
        .query_row("PRAGMA page_size", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    let backup = Backup::new(src, dest).map_err(|e| e.to_string())?;
    loop {
        let step = backup.step(EXPORT_STEP_PAGES).map_err(|e| e.to_string())?;
        let p = backup.progress();
        let total = p.pagecount as u64 * page_size;
        progress(TransferProgress {
            phase: TransferPhase::Export,
            done: total - p.remaining as u64 * page_size,
            total,
        });
        match step {
            StepResult::Done => return Ok(()),
            StepResult::Busy | StepResult::Locked => thread::sleep(Duration::from_millis(50)),
            _ => {}
        }
    }
}

/// Erster Teil des Imports, ohne die laufende Datenbank anzufassen (die App bleibt benutzbar):
/// `source` (ein Export oder eine Kopie von `app.db`) neben die Datenbank an `db_path` kopieren
/// und prüfen. Meldet beim Kopieren laufend Fortschritt, beim Prüfen nur „läuft“.
/// Liefert die geprüfte Kopie für `replace`.
pub fn prepare_import(
    db_path: &Path,
    source: &Path,
    mut progress: impl FnMut(TransferProgress),
) -> std::result::Result<PathBuf, String> {
    if is_same_file(db_path, source) {
        return Err("Die Datei ist die laufende Datenbank.".into());
    }
    // Die bisherige Datenbank bleibt bis zum Schluss erhalten, die Kopie kommt also dazu
    let size = fs::metadata(source).map_err(|e| format!("Datei konnte nicht gelesen werden: {e}"))?.len();
    disk::check_room(db_path.parent().unwrap_or(Path::new(".")), size)?;

    let incoming = with_suffix(db_path, ".import");
    let prepared = copy_file(source, &incoming, &mut progress)
        .map_err(|e| format!("Datei konnte nicht gelesen werden: {e}"))
        .and_then(|()| {
            progress(TransferProgress { phase: TransferPhase::Check, done: 0, total: 0 });
            check_import(&incoming)
        });
    match prepared {
        Ok(()) => Ok(incoming),
        Err(e) => {
            let _ = fs::remove_file(&incoming);
            Err(e)
        }
    }
}

/// Zweiter Teil des Imports: die laufende Datenbank durch die geprüfte Kopie `incoming`
/// ersetzen. Exporte älterer App-Versionen werden beim Öffnen migriert. Schlägt etwas fehl,
/// bleibt der bisherige Stand.
pub fn replace(conn: &mut Connection, incoming: &Path) -> std::result::Result<(), String> {
    let db_path = PathBuf::from(conn.path().ok_or("Speicherort der Datenbank unbekannt")?);
    let backup = with_suffix(&db_path, ".bak");

    let prepared = remove_if_exists(&backup).map_err(|e| e.to_string()).and_then(|()| {
        // WAL vollständig in die Datei übertragen, damit nach dem Schließen nur diese bleibt
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .map_err(|e| e.to_string())
    });
    if let Err(e) = prepared {
        let _ = fs::remove_file(incoming);
        return Err(e);
    }

    if let Err(e) = close(conn) {
        let _ = fs::remove_file(incoming);
        return Err(e);
    }

    // Bisherige Datei zur Seite legen, bis die neue sich öffnen lässt
    if let Err(e) = fs::rename(&db_path, &backup) {
        let _ = fs::remove_file(incoming);
        *conn = open(&db_path).map_err(|e| e.to_string())?;
        return Err(format!("Datenbank konnte nicht ersetzt werden: {e}"));
    }
    let swapped = remove_wal_files(&db_path)
        .and_then(|()| fs::rename(incoming, &db_path))
        .map_err(|e| e.to_string())
        .and_then(|()| open(&db_path).map_err(|e| e.to_string()));

    match swapped {
        Ok(new_conn) => {
            *conn = new_conn;
            let _ = fs::remove_file(&backup);
            Ok(())
        }
        Err(e) => {
            // Bisherigen Stand wiederherstellen
            let _ = fs::remove_file(incoming);
            let _ = remove_if_exists(&db_path).and_then(|()| remove_wal_files(&db_path));
            fs::rename(&backup, &db_path).map_err(|e| e.to_string())?;
            *conn = open(&db_path).map_err(|e| e.to_string())?;
            Err(format!("Import fehlgeschlagen, die bisherige Datenbank bleibt erhalten: {e}"))
        }
    }
}

/// Kopiert `source` blockweise nach `target` und meldet nach jedem Block den Fortschritt
fn copy_file(
    source: &Path,
    target: &Path,
    progress: &mut impl FnMut(TransferProgress),
) -> std::io::Result<()> {
    let total = fs::metadata(source)?.len();
    let mut reader = File::open(source)?;
    let mut writer = File::create(target)?;
    let mut buffer = vec![0; COPY_CHUNK_BYTES];
    let mut done = 0;
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            return writer.sync_all();
        }
        writer.write_all(&buffer[..read])?;
        done += read as u64;
        progress(TransferProgress { phase: TransferPhase::Copy, done, total });
    }
}

/// Prüft, ob `path` eine intakte Datenbank dieser App ist, die sich übernehmen lässt
fn check_import(path: &Path) -> std::result::Result<(), String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    check_version(&conn)?;

    let check: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if check != "ok" {
        return Err(format!("Die Datei ist beschädigt: {check}"));
    }
    Ok(())
}

/// Prüft, ob die vorhandene Datei `path` eine Datenbank dieser App ist, die `open` übernehmen
/// kann (ohne `quick_check`, das bei großen Datenbanken Minuten dauert)
pub fn check_existing(path: &Path) -> std::result::Result<(), String> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    check_version(&conn)
}

/// Schemaversion und Tabellen: von dieser App und nicht von einer neueren Version
fn check_version(conn: &Connection) -> std::result::Result<(), String> {
    let not_ours = |_| "Die Datei ist keine Datenbank dieser App.".to_string();
    let version: i32 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(not_ours)?;
    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master \
             WHERE type = 'table' AND name IN ('folders', 'images', 'image_data')",
            [],
            |row| row.get(0),
        )
        .map_err(not_ours)?;
    if version < schema::MIN_KEPT_VERSION || tables < 3 {
        return Err("Die Datei ist keine Datenbank dieser App.".into());
    }
    if version > schema::VERSION {
        return Err("Die Datei stammt von einer neueren Version der App – bitte zuerst die App aktualisieren.".into());
    }
    Ok(())
}

/// Keine Ordner und keine eigenen Tags (nur der feste Top-Tag) – etwa direkt nach dem ersten Start
pub fn is_empty(conn: &Connection) -> Result<bool> {
    conn.query_row(
        "SELECT NOT EXISTS (SELECT 1 FROM folders) AND NOT EXISTS (SELECT 1 FROM tags WHERE name <> ?1)",
        params![TOP_TAG],
        |row| row.get(0),
    )
}

/// Datenbankdatei an `db_path` samt WAL-Nebendateien löschen (die Verbindung muss geschlossen sein)
pub fn remove_files(db_path: &Path) -> std::io::Result<()> {
    remove_if_exists(db_path)?;
    remove_wal_files(db_path)
}

/// `path` ist die Datei der laufenden Datenbank an `db_path`
pub fn is_same_file(db_path: &Path, path: &Path) -> bool {
    match (fs::canonicalize(db_path), fs::canonicalize(path)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// `app.db` → z. B. `app.db-wal`
fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path);
    name.push(suffix);
    name.into()
}

/// Nebendateien des WAL-Modus; nach einem Checkpoint mit TRUNCATE ohne Inhalt
fn remove_wal_files(db_path: &Path) -> std::io::Result<()> {
    remove_if_exists(&with_suffix(db_path, "-wal"))?;
    remove_if_exists(&with_suffix(db_path, "-shm"))
}

fn remove_if_exists(path: &Path) -> std::io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

/// Gibt freie Seiten an das Dateisystem zurück. Das Pragma liefert pro freigegebener
/// Seite eine Zeile und arbeitet nur weiter, solange diese abgerufen werden.
/// Der Checkpoint überträgt das Ergebnis aus dem WAL, sodass die Datei sofort schrumpft.
pub(crate) fn incremental_vacuum(conn: &Connection) -> Result<()> {
    let mut stmt = conn.prepare("PRAGMA incremental_vacuum")?;
    let mut rows = stmt.query([])?;
    while rows.next()?.is_some() {}
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
}
