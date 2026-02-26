use rusqlite::{Connection, Result};
use std::path::Path;

/// Repräsentiert einen Eintrag in der images-Tabelle
#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct ImageRecord {
    pub id: i64,
    pub file_path: String,
    pub file_name: String,
    pub added_at: String,
    pub tags: Option<String>,
}

/// Öffnet die SQLite-Datenbank an `db_path` und legt das Schema an falls nötig
pub fn open(db_path: &Path) -> Result<Connection> {
    let conn = Connection::open(db_path)?;

    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS images (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT    NOT NULL UNIQUE,
            file_name TEXT    NOT NULL,
            added_at  TEXT    NOT NULL DEFAULT (datetime('now')),
            tags      TEXT
        );
        ",
    )?;

    Ok(conn)
}
