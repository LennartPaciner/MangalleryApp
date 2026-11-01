//! Lokale SQLite-Datenbank: Öffnen und Wartung der Datei; Abfragen liegen in den Untermodulen.

pub mod folders;
pub mod images;
pub mod models;
mod schema;
pub mod tags;

use rusqlite::{params, Connection, Result};
use std::path::Path;

use models::{ArtistStats, DbInfo};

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
    conn.execute_batch(
        "
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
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
        DELETE FROM folder_tags;
        DELETE FROM folders;
        ",
    )?;
    tx.execute("DELETE FROM tags WHERE name <> ?1", params![TOP_TAG])?;
    tx.commit()?;

    incremental_vacuum(conn)
}

/// Gibt freie Seiten an das Dateisystem zurück. Das Pragma liefert pro freigegebener
/// Seite eine Zeile und arbeitet nur weiter, solange diese abgerufen werden.
/// Der Checkpoint überträgt das Ergebnis aus dem WAL, sodass die Datei sofort schrumpft.
fn incremental_vacuum(conn: &Connection) -> Result<()> {
    let mut stmt = conn.prepare("PRAGMA incremental_vacuum")?;
    let mut rows = stmt.query([])?;
    while rows.next()?.is_some() {}
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
}
