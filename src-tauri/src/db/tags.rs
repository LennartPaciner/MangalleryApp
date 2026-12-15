//! Tags: Verwaltung (anlegen, umbenennen/zusammenführen, löschen) und Zuordnung zu Ordnern

use rusqlite::{params, Connection, OptionalExtension, Result};
use std::collections::HashSet;

use super::models::{NamedTag, TagInfo, TagPage, TagWeight};

/// Alle Tags alphabetisch (Umlaute beim Grundbuchstaben), mit Anzahl der zugeordneten Galerien.
/// Mangas zählen nicht mit – sie haben ihre eigene Übersicht mit eigenen Zahlen.
pub fn all(conn: &Connection) -> Result<Vec<TagInfo>> {
    let mut tags = conn
        .prepare(
            "SELECT t.id, t.name, COUNT(f.artist) \
             FROM tags t \
             LEFT JOIN folder_tags ft ON ft.tag_id = t.id \
             LEFT JOIN folders f ON f.artist = ft.artist AND f.title = ft.title AND f.kind = 'gallery' \
             GROUP BY t.id",
        )?
        .query_map([], |row| {
            Ok(TagInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                folder_count: row.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>>>()?;
    // SQLite sortiert Umlaute hinter „z“; so steht „Ärger“ wie in der Alphabet-Leiste bei A
    tags.sort_by_cached_key(|t| {
        t.name
            .to_lowercase()
            .replace('ä', "a")
            .replace('ö', "o")
            .replace('ü', "u")
            .replace('ß', "ss")
    });
    Ok(tags)
}

/// Tags nach Anfangsbuchstabe und/oder Suchtext filtern und den Ausschnitt ab `offset` liefern
/// (ohne `limit` alle Treffer). Die Suche ignoriert Groß-/Kleinschreibung. Ohne Buchstabe
/// („Alle“) stehen die meistgenutzten Tags oben, bei gleicher Anzahl alphabetisch.
pub fn page(
    all: Vec<TagInfo>,
    letter: Option<&str>,
    search: Option<&str>,
    offset: usize,
    limit: Option<usize>,
) -> TagPage {
    let mut letters: Vec<String> = all.iter().map(|t| initial(&t.name).to_string()).collect();
    letters.sort();
    letters.dedup();
    let all_count = all.len();

    let search = search.map(str::to_lowercase).filter(|s| !s.is_empty());
    let mut matching: Vec<TagInfo> = all
        .into_iter()
        .filter(|t| letter.map_or(true, |l| initial(&t.name).to_string() == l))
        .filter(|t| search.as_ref().map_or(true, |s| t.name.to_lowercase().contains(s.as_str())))
        .collect();
    if letter.is_none() {
        // Stabil: die alphabetische Reihenfolge aus `all` bleibt bei gleicher Anzahl erhalten
        matching.sort_by(|a, b| b.folder_count.cmp(&a.folder_count));
    }
    let total = matching.len();
    let tags = matching
        .into_iter()
        .skip(offset)
        .take(limit.unwrap_or(usize::MAX))
        .collect();

    TagPage { tags, total, all_count, letters }
}

/// Anfangsbuchstabe für die Alphabet-Leiste: A–Z (Umlaute beim Grundbuchstaben), sonst „#“
fn initial(name: &str) -> char {
    let first = name.chars().next().and_then(|c| c.to_lowercase().next());
    match first {
        Some('ä') => 'A',
        Some('ö') => 'O',
        Some('ü') => 'U',
        Some('ß') => 'S',
        Some(c) if c.is_ascii_alphabetic() => c.to_ascii_uppercase(),
        _ => '#',
    }
}

/// Neuen Tag anlegen. Gibt `false` zurück, wenn es ihn bereits gibt (ohne Groß-/Kleinschreibung).
pub fn add(conn: &Connection, name: &str) -> Result<bool> {
    let inserted = conn.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", params![name])?;
    Ok(inserted > 0)
}

/// Tag umbenennen. Gibt es den neuen Namen schon als anderen Tag, werden beide zusammengeführt:
/// die Ordner des umbenannten Tags bekommen den vorhandenen, der umbenannte entfällt.
pub fn rename(conn: &mut Connection, id: i64, name: &str) -> Result<()> {
    let tx = conn.transaction()?;
    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM tags WHERE name = ?1 AND id <> ?2",
            params![name, id],
            |row| row.get(0),
        )
        .optional()?;
    match existing {
        Some(target) => {
            // Ordner, die beide Tags haben, behalten ihre Zuordnung zum vorhandenen Tag;
            // übernommene kommen ans Ende ihrer Gewichtsstufe
            tx.execute(
                "UPDATE OR IGNORE folder_tags SET tag_id = ?1, position = NULL WHERE tag_id = ?2",
                params![target, id],
            )?;
            tx.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
        }
        None => {
            tx.execute("UPDATE tags SET name = ?1 WHERE id = ?2", params![name, id])?;
        }
    }
    tx.commit()
}

/// Tag löschen; seine Zuordnungen zu Ordnern entfallen über ON DELETE CASCADE
pub fn delete(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
    Ok(())
}

/// Tags eines Ordners mit ihrem Gewicht
pub fn of_folder(conn: &Connection, artist: &str, title: &str) -> Result<Vec<TagWeight>> {
    conn.prepare("SELECT tag_id, weight FROM folder_tags WHERE artist = ?1 AND title = ?2")?
        .query_map(params![artist, title], |row| {
            Ok(TagWeight { id: row.get(0)?, weight: row.get(1)? })
        })?
        .collect()
}

/// Tags eines Ordners mit Namen und Anzahl aller Galerien je Tag (wie in der Tag-Galerie, ohne
/// Mangas): höchstes Gewicht zuerst, sonst alphabetisch
pub fn named_of_folder(conn: &Connection, artist: &str, title: &str) -> Result<Vec<NamedTag>> {
    conn.prepare(
        "SELECT t.name, ft.weight, \
                (SELECT COUNT(*) FROM folder_tags x \
                 JOIN folders f ON f.artist = x.artist AND f.title = x.title \
                 WHERE x.tag_id = ft.tag_id AND f.kind = 'gallery') \
         FROM folder_tags ft JOIN tags t ON t.id = ft.tag_id \
         WHERE ft.artist = ?1 AND ft.title = ?2 \
         ORDER BY ft.weight DESC, t.name COLLATE NOCASE",
    )?
    .query_map(params![artist, title], |row| {
        Ok(NamedTag { name: row.get(0)?, weight: row.get(1)?, folder_count: row.get(2)? })
    })?
    .collect()
}

/// Tags eines Ordners ersetzen. Nur vorhandene Tags (per ID), neue werden hier nicht angelegt.
/// Neue Zuordnungen und solche mit geändertem Gewicht stehen danach am Ende ihrer Gewichtsstufe
/// (Position leer); unveränderte behalten ihre Position.
/// Gewichte außerhalb von 1–10 lehnt die Datenbank ab (CHECK) und die Transaktion wird verworfen.
/// Bewusst kein INSERT OR IGNORE: das würde auch den CHECK still übergehen und die Zuordnung verlieren.
pub fn set_for_folder(conn: &mut Connection, artist: &str, title: &str, tags: &[TagWeight]) -> Result<()> {
    let tx = conn.transaction()?;
    let keep: HashSet<i64> = tags.iter().map(|t| t.id).collect();
    let existing = tx
        .prepare("SELECT tag_id FROM folder_tags WHERE artist = ?1 AND title = ?2")?
        .query_map(params![artist, title], |row| row.get::<_, i64>(0))?
        .collect::<Result<Vec<_>>>()?;
    for id in existing.into_iter().filter(|id| !keep.contains(id)) {
        tx.execute(
            "DELETE FROM folder_tags WHERE artist = ?1 AND title = ?2 AND tag_id = ?3",
            params![artist, title, id],
        )?;
    }
    for tag in tags {
        tx.execute(
            "INSERT INTO folder_tags (artist, title, tag_id, weight) VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT (artist, title, tag_id) DO UPDATE SET \
                position = CASE WHEN weight = excluded.weight THEN position END, \
                weight = excluded.weight",
            params![artist, title, tag.id, tag.weight],
        )?;
    }
    tx.commit()
}

/// Tags einem vorhandenen Ordner zuordnen (Standardgewicht); unbekannte Tags werden angelegt.
/// Ohne Ordner (z. B. alle Bilder waren Duplikate) passiert nichts.
pub fn add_to_folder(conn: &mut Connection, artist: &str, title: &str, tags: &[String]) -> Result<()> {
    let tx = conn.transaction()?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM folders WHERE artist = ?1 AND title = ?2)",
        params![artist, title],
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(());
    }
    for tag in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        tx.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", params![tag])?;
        tx.execute(
            "INSERT OR IGNORE INTO folder_tags (artist, title, tag_id) \
             SELECT ?1, ?2, id FROM tags WHERE name = ?3",
            params![artist, title, tag],
        )?;
    }
    tx.commit()
}
