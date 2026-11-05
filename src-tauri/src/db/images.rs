//! Bilder: Metadaten eines Ordners, Speichern und Ausliefern der Bilddaten

use rusqlite::{params, Connection, OptionalExtension, Result};

use super::incremental_vacuum;
use super::models::{ImageRecord, SaveResult};
use crate::imaging::ProcessedImage;

/// Alle Bilder eines Ordners (ohne Binärdaten, für Listings); bei Mangas alle Seiten aller Kapitel
pub fn folder_images(conn: &Connection, artist: &str, title: &str) -> Result<Vec<ImageRecord>> {
    conn.prepare(
        "SELECT id, artist, title, file_name, added_at, width, height, file_size, content_hash \
         FROM images \
         WHERE artist = ?1 AND title = ?2 \
         ORDER BY id",
    )?
    .query_map(params![artist, title], |row| {
        Ok(ImageRecord {
            id: row.get(0)?,
            artist: row.get(1)?,
            title: row.get(2)?,
            file_name: row.get(3)?,
            added_at: row.get(4)?,
            width: row.get(5)?,
            height: row.get(6)?,
            file_size: row.get(7)?,
            content_hash: row.get(8)?,
        })
    })?
    .collect()
}

/// ID des Bildes mit diesem Inhalts-Hash, falls schon gespeichert
pub fn find_by_hash(conn: &Connection, hash: &str) -> Result<Option<i64>> {
    conn.query_row(
        "SELECT id FROM images WHERE content_hash = ?1",
        params![hash],
        |row| row.get(0),
    )
    .optional()
}

/// Aufbereitetes Bild in den Ordner Künstler + Titel speichern; der Ordner wird bei Bedarf angelegt.
/// Wurde derselbe Inhalt inzwischen parallel gespeichert, wird das als Duplikat gemeldet.
pub fn insert(
    conn: &mut Connection,
    artist: &str,
    title: &str,
    file_name: &str,
    hash: &str,
    image: &ProcessedImage,
) -> Result<SaveResult> {
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO folders (artist, title) VALUES (?1, ?2)",
        params![artist, title],
    )?;

    let inserted = tx.execute(
        "INSERT OR IGNORE INTO images \
         (artist, title, file_name, width, height, file_size, content_hash) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![artist, title, file_name, image.width, image.height, image.data.len(), hash],
    )?;
    if inserted == 0 {
        // Gleicher Inhalt wurde parallel bereits gespeichert; die Transaktion verfällt
        let id = tx.query_row("SELECT id FROM images WHERE content_hash = ?1", params![hash], |row| {
            row.get(0)
        })?;
        return Ok(SaveResult { id, is_duplicate: true });
    }

    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO image_data (image_id, mime, thumb, data) VALUES (?1, ?2, ?3, ?4)",
        params![id, image.mime, image.thumb, image.data],
    )?;
    tx.commit()?;
    Ok(SaveResult { id, is_duplicate: false })
}

/// Bilder eines abgebrochenen Speichervorgangs wieder entfernen (Bilddaten über ON DELETE CASCADE).
/// Dadurch leere Kapitel (Manga) werden mit entfernt. Bleibt der Ordner ohne Bilder und Tags, war
/// er neu und wird ebenfalls gelöscht. Gibt die Anzahl entfernter Bilder zurück.
pub fn discard(conn: &mut Connection, artist: &str, title: &str, ids: &[i64]) -> Result<usize> {
    let tx = conn.transaction()?;
    let mut deleted = 0;
    {
        let mut stmt = tx.prepare("DELETE FROM images WHERE id = ?1 AND artist = ?2 AND title = ?3")?;
        for id in ids {
            deleted += stmt.execute(params![id, artist, title])?;
        }
    }
    tx.execute(
        "DELETE FROM chapters WHERE artist = ?1 AND title = ?2 \
         AND NOT EXISTS (SELECT 1 FROM images WHERE chapter_id = chapters.id)",
        params![artist, title],
    )?;
    tx.execute(
        "DELETE FROM folders WHERE artist = ?1 AND title = ?2 \
         AND NOT EXISTS (SELECT 1 FROM images WHERE artist = ?1 AND title = ?2) \
         AND NOT EXISTS (SELECT 1 FROM folder_tags WHERE artist = ?1 AND title = ?2)",
        params![artist, title],
    )?;
    tx.commit()?;

    incremental_vacuum(conn)?;
    Ok(deleted)
}

/// Bilddaten für das img-Protokoll: (MIME-Typ, Bytes) des Vollbilds oder der Vorschau
pub fn load(conn: &Connection, hash: &str, thumb: bool) -> Result<Option<(String, Vec<u8>)>> {
    let sql = if thumb {
        "SELECT 'image/webp', d.thumb FROM image_data d JOIN images i ON i.id = d.image_id WHERE i.content_hash = ?1"
    } else {
        "SELECT d.mime, d.data FROM image_data d JOIN images i ON i.id = d.image_id WHERE i.content_hash = ?1"
    };
    conn.query_row(sql, params![hash], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()
}
