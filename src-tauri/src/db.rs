use rusqlite::{Connection, Result};
use std::path::Path;

/// Repräsentiert einen Eintrag in der images-Tabelle (ohne image_data für Listings)
#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct ImageRecord {
    pub id: i64,
    pub file_name: String,
    pub added_at: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub file_size: Option<i64>,
    pub tags: Option<String>,
}

/// Öffnet die SQLite-Datenbank an `db_path` und migriert das Schema falls nötig.
/// Schema-Version 3: content_hash SHA-256 als UNIQUE-Constraint für Duplikatschutz.
pub fn open(db_path: &Path) -> Result<Connection> {
    let conn = Connection::open(db_path)?;

    let version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    if version < 3 {
        conn.execute_batch(
            "
            DROP TABLE IF EXISTS images;
            CREATE TABLE IF NOT EXISTS images (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                file_name     TEXT    NOT NULL,
                added_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                width         INTEGER,
                height        INTEGER,
                file_size     INTEGER,
                tags          TEXT,
                content_hash  TEXT    NOT NULL UNIQUE,
                image_data    BLOB    NOT NULL
            );
            PRAGMA user_version = 3;
            ",
        )?;
    }

    Ok(conn)
}
