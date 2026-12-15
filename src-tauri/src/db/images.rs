//! Bilder: Metadaten eines Ordners, Speichern und Ausliefern der Bilddaten

use rusqlite::{params, Connection, OptionalExtension, Result};
use std::collections::HashSet;

use super::incremental_vacuum;
use super::models::{ImageName, ImageRecord, ReplacedImages, SaveResult};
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

/// Galerie auf den Inhalt eines neuen Ordners bringen, nachdem dessen Bilder mit `insert` gespeichert
/// (bzw. als vorhanden erkannt) wurden. `entries` sind alle Bilder des neuen Ordners: Bilder dieser
/// Galerie bekommen den neuen Dateinamen (der die Reihenfolge bestimmt), alle übrigen Bilder der
/// Galerie werden entfernt. Einträge aus anderen Ordnern (Duplikate) werden nur gezählt.
/// Ordner, Tags und Positionen bleiben unberührt. Bliebe kein Bild übrig, ändert sich nichts
/// und das Ergebnis ist `None`.
pub fn replace(conn: &mut Connection, artist: &str, title: &str, entries: &[ImageName]) -> Result<Option<ReplacedImages>> {
    let tx = conn.transaction()?;
    let current = tx
        .prepare("SELECT id FROM images WHERE artist = ?1 AND title = ?2")?
        .query_map(params![artist, title], |row| row.get(0))?
        .collect::<Result<HashSet<i64>>>()?;

    let mut keep = HashSet::new();
    let mut foreign = 0;
    {
        let mut rename = tx.prepare("UPDATE images SET file_name = ?1 WHERE id = ?2")?;
        for entry in entries {
            if !current.contains(&entry.id) {
                foreign += 1;
            } else if keep.insert(entry.id) {
                // Gleicher Inhalt mehrfach im neuen Ordner: der erste Name gilt
                rename.execute(params![entry.file_name, entry.id])?;
            }
        }
    }
    if keep.is_empty() {
        return Ok(None); // Transaktion verfällt, die Galerie bleibt wie sie war
    }

    let mut removed = 0;
    {
        let mut delete = tx.prepare("DELETE FROM images WHERE id = ?1")?;
        for id in current.difference(&keep) {
            removed += delete.execute(params![id])?;
        }
    }
    tx.commit()?;

    if removed > 0 {
        incremental_vacuum(conn)?;
    }
    Ok(Some(ReplacedImages { count: keep.len(), removed, foreign }))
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn image(n: u8) -> ProcessedImage {
        ProcessedImage { mime: "image/webp", data: vec![n], thumb: vec![n], width: 10, height: 20 }
    }

    fn save(conn: &mut Connection, title: &str, file: &str, n: u8) -> i64 {
        insert(conn, "Künstler", title, file, &format!("hash{n}"), &image(n)).unwrap().id
    }

    fn names(conn: &Connection) -> Vec<(String, String)> {
        let mut list: Vec<_> = folder_images(conn, "Künstler", "Galerie")
            .unwrap()
            .into_iter()
            .map(|r| (r.file_name, r.content_hash))
            .collect();
        list.sort();
        list
    }

    fn entry(id: i64, file_name: &str) -> ImageName {
        ImageName { id, file_name: file_name.into() }
    }

    #[test]
    fn replaces_gallery_images_and_keeps_folder_and_tags() {
        let path = std::env::temp_dir().join(format!("images-test-replace-{}.db", std::process::id()));
        let _ = db::remove_files(&path);
        let mut conn = db::open(&path).unwrap();

        let a = save(&mut conn, "Galerie", "x_01", 1);
        let _b = save(&mut conn, "Galerie", "x_02", 2);
        let c = save(&mut conn, "Galerie", "x_03", 3);
        let other = save(&mut conn, "Andere", "y_01", 9);
        crate::db::tags::add_to_folder(&mut conn, "Künstler", "Galerie", &["Tag".to_string()]).unwrap();

        // Neuer Ordner: Bild 3 zuerst, Bild 1 doppelt, Bild 2 fehlt, ein neues Bild, ein Duplikat aus „Andere“
        let new = save(&mut conn, "Galerie", "z_03", 4);
        let entries = [entry(c, "z_01"), entry(a, "z_02"), entry(a, "z_02b"), entry(new, "z_03"), entry(other, "z_04")];
        let result = replace(&mut conn, "Künstler", "Galerie", &entries).unwrap();

        assert_eq!(result, Some(ReplacedImages { count: 3, removed: 1, foreign: 1 }));
        let expected: Vec<(String, String)> =
            [("z_01", "hash3"), ("z_02", "hash1"), ("z_03", "hash4")].map(|(n, h)| (n.into(), h.into())).into();
        assert_eq!(names(&conn), expected);
        assert_eq!(crate::db::tags::of_folder(&conn, "Künstler", "Galerie").unwrap().len(), 1);
        assert_eq!(folder_images(&conn, "Künstler", "Andere").unwrap().len(), 1);

        // Nur Fremdes: nichts ändert sich
        assert_eq!(replace(&mut conn, "Künstler", "Galerie", &[entry(other, "w")]).unwrap(), None);
        assert_eq!(names(&conn), expected);

        drop(conn);
        let _ = db::remove_files(&path);
    }

    #[test]
    fn same_name_with_new_content_replaces_old_image() {
        let path = std::env::temp_dir().join(format!("images-test-same-name-{}.db", std::process::id()));
        let _ = db::remove_files(&path);
        let mut conn = db::open(&path).unwrap();

        let old_bild1 = save(&mut conn, "Galerie", "bild1", 1);
        let bild2 = save(&mut conn, "Galerie", "bild2", 2);

        // Neuer Ordner: „bild1“ mit anderem Inhalt (wird neu gespeichert), „bild2“ unverändert
        // (wird als vorhanden erkannt und liefert die alte ID) – kurzzeitig zwei Bilder namens „bild1“
        let new_bild1 = insert(&mut conn, "Künstler", "Galerie", "bild1", "hash5", &image(5)).unwrap();
        let same_bild2 = insert(&mut conn, "Künstler", "Galerie", "bild2", "hash2", &image(2)).unwrap();
        assert!(!new_bild1.is_duplicate);
        assert!(same_bild2.is_duplicate);
        assert_eq!(same_bild2.id, bild2);
        assert_eq!(folder_images(&conn, "Künstler", "Galerie").unwrap().len(), 3);

        let entries = [entry(new_bild1.id, "bild1"), entry(same_bild2.id, "bild2")];
        let result = replace(&mut conn, "Künstler", "Galerie", &entries).unwrap();

        // Das alte „bild1“ (anderer Inhalt) ist weg, das neue und das unveränderte „bild2“ bleiben
        assert_eq!(result, Some(ReplacedImages { count: 2, removed: 1, foreign: 0 }));
        let ids: HashSet<i64> =
            folder_images(&conn, "Künstler", "Galerie").unwrap().into_iter().map(|r| r.id).collect();
        assert_eq!(ids, HashSet::from([new_bild1.id, bild2]));
        assert!(!ids.contains(&old_bild1));
        let expected: Vec<(String, String)> =
            [("bild1", "hash5"), ("bild2", "hash2")].map(|(n, h)| (n.into(), h.into())).into();
        assert_eq!(names(&conn), expected);
        // Bilddaten des alten „bild1“ sind mit entfernt (ON DELETE CASCADE)
        assert_eq!(load(&conn, "hash1", true).unwrap(), None);

        drop(conn);
        let _ = db::remove_files(&path);
    }
}
