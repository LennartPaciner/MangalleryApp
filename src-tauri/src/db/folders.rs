//! Ordner: Übersichten mit Titelbild, Tag-Galerie (Reihenfolge nach Gewicht), Löschen

use rusqlite::{params, Connection, OptionalExtension, Result, Row};
use std::cmp::Ordering;
use std::collections::HashMap;

use super::incremental_vacuum;
use super::models::{FolderSummary, TaggedFolders};

/// Reihenfolge der Ordner eines Tags: höchstes Gewicht zuerst, innerhalb eines Gewichts nach der
/// per Drag & Drop festgelegten Position. Noch nicht einsortierte (Position leer, z. B. neu
/// zugeordnet) folgen dahinter, untereinander nach Künstler und Titel – ohne Drag & Drop ist das
/// die alphabetische Standardreihenfolge.
const TAGGED_ORDER: &str =
    "ft.weight DESC, ft.position ASC NULLS LAST, ft.artist COLLATE NOCASE, ft.title COLLATE NOCASE";

/// Art eines Ordners: Galerie (Bilder direkt im Ordner) oder Manga-Werk (Bilder in Kapiteln)
pub const GALLERY: &str = "gallery";
pub const MANGA: &str = "manga";

/// Ordner aus einer Zeile (Künstler, Titel, Bildanzahl); Tags und Titelbild folgen separat
fn summary_from_row(row: &Row, weight: Option<i64>) -> Result<FolderSummary> {
    Ok(FolderSummary {
        artist: row.get(0)?,
        title: row.get(1)?,
        tags: Vec::new(),
        image_count: row.get(2)?,
        cover_hash: None,
        weight,
        kind: GALLERY.to_string(),
    })
}

/// Alle Ordner nach Künstler und Titel sortiert, mit Tags, Bildanzahl und Titelbild.
/// Für alle Ordner auf einmal: Tags und Titelbilder je in einem Durchlauf statt pro Ordner.
pub fn all(conn: &Connection) -> Result<Vec<FolderSummary>> {
    let mut folders = conn
        .prepare(
            "SELECT f.artist, f.title, COUNT(i.id), f.kind \
             FROM folders f \
             LEFT JOIN images i ON i.artist = f.artist AND i.title = f.title \
             GROUP BY f.artist, f.title \
             ORDER BY f.artist COLLATE NOCASE, f.title COLLATE NOCASE",
        )?
        .query_map([], |row| Ok(FolderSummary { kind: row.get(3)?, ..summary_from_row(row, None)? }))?
        .collect::<Result<Vec<_>>>()?;

    let index: HashMap<(String, String), usize> = folders
        .iter()
        .enumerate()
        .map(|(i, f)| ((f.artist.clone(), f.title.clone()), i))
        .collect();

    let mut stmt = conn.prepare(
        "SELECT ft.artist, ft.title, t.name FROM folder_tags ft \
         JOIN tags t ON t.id = ft.tag_id \
         ORDER BY t.name COLLATE NOCASE",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let key: (String, String) = (row.get(0)?, row.get(1)?);
        if let Some(&i) = index.get(&key) {
            folders[i].tags.push(row.get(2)?);
        }
    }

    // Titelbild: erstes Bild in natürlicher Sortierung, wie es die Galerie zeigt
    let mut first_names: Vec<Option<String>> = vec![None; folders.len()];
    let mut stmt = conn.prepare("SELECT artist, title, file_name, content_hash FROM images")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let key: (String, String) = (row.get(0)?, row.get(1)?);
        let Some(&i) = index.get(&key) else { continue };
        let name: String = row.get(2)?;
        if first_names[i].as_deref().map_or(true, |best| natural_cmp(&name, best).is_lt()) {
            folders[i].cover_hash = Some(row.get(3)?);
            first_names[i] = Some(name);
        }
    }

    Ok(folders)
}

/// Ordner mit einem bestimmten Tag und mindestens `min_weight`, seitenweise in der Reihenfolge
/// von `TAGGED_ORDER`. Mit Tags, Bildanzahl und Titelbild.
pub fn tagged(
    conn: &Connection,
    tag: &str,
    min_weight: i64,
    offset: i64,
    limit: i64,
) -> Result<TaggedFolders> {
    let (total, tag_total) = conn.query_row(
        "SELECT COUNT(*) FILTER (WHERE ft.weight >= ?2), COUNT(*) \
         FROM folder_tags ft JOIN tags t ON t.id = ft.tag_id \
         JOIN folders f ON f.artist = ft.artist AND f.title = ft.title \
         WHERE t.name = ?1 AND f.kind = 'gallery'",
        params![tag, min_weight],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let mut folders = conn
        .prepare(&format!(
            "SELECT ft.artist, ft.title, \
                    (SELECT COUNT(*) FROM images i WHERE i.artist = ft.artist AND i.title = ft.title), \
                    ft.weight \
             FROM folder_tags ft JOIN tags t ON t.id = ft.tag_id \
             JOIN folders f ON f.artist = ft.artist AND f.title = ft.title \
             WHERE t.name = ?1 AND ft.weight >= ?2 AND f.kind = 'gallery' \
             ORDER BY {TAGGED_ORDER} \
             LIMIT ?3 OFFSET ?4"
        ))?
        .query_map(params![tag, min_weight, limit, offset], |row| {
            summary_from_row(row, Some(row.get(3)?))
        })?
        .collect::<Result<Vec<_>>>()?;
    fill_details(conn, &mut folders)?;

    Ok(TaggedFolders { folders, total, tag_total })
}

/// Tag-Suche: Ordner, die alle Tags aus `tags` haben (weitere sind erlaubt), seitenweise nach der
/// Summe der Gewichte dieser Tags – höchste zuerst, bei gleicher Summe nach Künstler und Titel.
/// `weight` ist die Summe. Gibt es einen der Tags nicht, passt kein Ordner.
pub fn with_all_tags(conn: &Connection, tags: &[String], offset: i64, limit: i64) -> Result<TaggedFolders> {
    let none = || TaggedFolders { folders: Vec::new(), total: 0, tag_total: 0 };
    // Namen vergleicht die Datenbank ohne Groß-/Kleinschreibung; doppelte zählen einmal
    let mut ids: Vec<i64> = Vec::new();
    for name in tags {
        let id = conn
            .query_row("SELECT id FROM tags WHERE name = ?1", params![name], |row| row.get(0))
            .optional()?;
        match id {
            Some(id) if !ids.contains(&id) => ids.push(id),
            Some(_) => {}
            None => return Ok(none()),
        }
    }
    if ids.is_empty() {
        return Ok(none());
    }

    // Nur Zahlen aus der Datenbank, daher direkt im SQL
    let id_list = ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
    let matching = format!(
        "SELECT ft.artist, ft.title, SUM(ft.weight) AS score FROM folder_tags ft \
         JOIN folders f ON f.artist = ft.artist AND f.title = ft.title \
         WHERE ft.tag_id IN ({id_list}) AND f.kind = 'gallery' \
         GROUP BY ft.artist, ft.title HAVING COUNT(*) = {}",
        ids.len()
    );
    let total: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM ({matching})"), [], |row| row.get(0))?;

    let mut folders = conn
        .prepare(&format!(
            "SELECT m.artist, m.title, \
                    (SELECT COUNT(*) FROM images i WHERE i.artist = m.artist AND i.title = m.title), \
                    m.score \
             FROM ({matching}) m \
             ORDER BY m.score DESC, m.artist COLLATE NOCASE, m.title COLLATE NOCASE \
             LIMIT ?1 OFFSET ?2"
        ))?
        .query_map(params![limit, offset], |row| summary_from_row(row, Some(row.get(3)?)))?
        .collect::<Result<Vec<_>>>()?;
    fill_details(conn, &mut folders)?;

    Ok(TaggedFolders { folders, total, tag_total: total })
}

/// Bis zu `limit` zufällig gewählte Ordner, die mindestens einen Tag haben (für die Startseite),
/// mit Tags, Bildanzahl und Titelbild
pub fn random(conn: &Connection, limit: i64) -> Result<Vec<FolderSummary>> {
    let mut folders = conn
        .prepare(
            "SELECT f.artist, f.title, \
                    (SELECT COUNT(*) FROM images i WHERE i.artist = f.artist AND i.title = f.title) \
             FROM folders f \
             WHERE f.kind = 'gallery' \
               AND EXISTS (SELECT 1 FROM folder_tags ft WHERE ft.artist = f.artist AND ft.title = f.title) \
             ORDER BY RANDOM() \
             LIMIT ?1",
        )?
        .query_map(params![limit], |row| summary_from_row(row, None))?
        .collect::<Result<Vec<_>>>()?;
    fill_details(conn, &mut folders)?;
    Ok(folders)
}

/// Alle Ordner eines Künstlers, unabhängig von ihren Tags, mit Tags, Bildanzahl und Titelbild.
/// Zuerst die per Drag & Drop einsortierten nach ihrer Position, dahinter die übrigen nach dem
/// Gewicht ihres stärksten Tags (höchstes zuerst, Ordner ohne Tags am Ende), bei gleichem Gewicht
/// nach Titel in natürlicher Sortierung.
pub fn by_artist(conn: &Connection, artist: &str) -> Result<Vec<FolderSummary>> {
    let mut rows = conn
        .prepare(
            "SELECT f.artist, f.title, \
                    (SELECT COUNT(*) FROM images i WHERE i.artist = f.artist AND i.title = f.title), \
                    (SELECT MAX(ft.weight) FROM folder_tags ft WHERE ft.artist = f.artist AND ft.title = f.title), \
                    f.artist_position, f.kind \
             FROM folders f \
             WHERE f.artist = ?1",
        )?
        .query_map(params![artist], |row| {
            let folder = FolderSummary { kind: row.get(5)?, ..summary_from_row(row, row.get(3)?)? };
            Ok((folder, row.get::<_, Option<i64>>(4)?))
        })?
        .collect::<Result<Vec<_>>>()?;
    rows.sort_by(|(a, a_pos), (b, b_pos)| {
        // Einsortierte vor den übrigen; Option: None < Some, absteigend landen Ordner ohne Tags am Ende
        match (a_pos, b_pos) {
            (Some(x), Some(y)) => x.cmp(y),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => b.weight.cmp(&a.weight),
        }
        .then_with(|| natural_cmp(&a.title, &b.title))
    });
    let mut folders: Vec<FolderSummary> = rows.into_iter().map(|(folder, _)| folder).collect();
    fill_details(conn, &mut folders)?;
    Ok(folders)
}

/// Reihenfolge der Künstler-Galerie speichern: `titles` in der neuen Reihenfolge bekommen die
/// Positionen 0, 1, 2, … Ordner des Künstlers, die nicht genannt sind (z. B. inzwischen neu
/// importiert), bleiben unsortiert und stehen dahinter.
pub fn reorder_artist(conn: &mut Connection, artist: &str, titles: &[String]) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute("UPDATE folders SET artist_position = NULL WHERE artist = ?1", params![artist])?;
    {
        let mut update =
            tx.prepare("UPDATE folders SET artist_position = ?1 WHERE artist = ?2 AND title = ?3")?;
        for (position, title) in titles.iter().enumerate() {
            update.execute(params![position as i64, artist, title])?;
        }
    }
    tx.commit()
}

/// Anzahl der Ordner eines Künstlers
pub fn count_of_artist(conn: &Connection, artist: &str) -> Result<i64> {
    conn.query_row("SELECT COUNT(*) FROM folders WHERE artist = ?1", params![artist], |row| row.get(0))
}

/// Tags und Titelbild für eine überschaubare Anzahl Ordner nachtragen (je Ordner per Index)
fn fill_details(conn: &Connection, folders: &mut [FolderSummary]) -> Result<()> {
    let mut tags_stmt = conn.prepare(
        "SELECT t.name FROM folder_tags ft JOIN tags t ON t.id = ft.tag_id \
         WHERE ft.artist = ?1 AND ft.title = ?2 ORDER BY t.name COLLATE NOCASE",
    )?;
    let mut images_stmt =
        conn.prepare("SELECT file_name, content_hash FROM images WHERE artist = ?1 AND title = ?2")?;
    for folder in folders {
        folder.tags = tags_stmt
            .query_map(params![folder.artist, folder.title], |row| row.get(0))?
            .collect::<Result<Vec<_>>>()?;
        if folder.kind == MANGA {
            // Manga: erste Seite des ersten Kapitels (Seiten verschiedener Kapitel heißen oft gleich)
            folder.cover_hash = super::manga::cover(conn, &folder.artist, &folder.title)?;
            continue;
        }
        // Titelbild: erstes Bild in natürlicher Sortierung, wie es die Galerie zeigt
        let images = images_stmt
            .query_map(params![folder.artist, folder.title], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>>>()?;
        folder.cover_hash = images
            .into_iter()
            .min_by(|a, b| natural_cmp(&a.0, &b.0))
            .map(|(_, hash)| hash);
    }
    Ok(())
}

/// Ordner in der Tag-Galerie verschieben: er bekommt `weight` und steht innerhalb dieses Gewichts
/// direkt vor `before` (ohne `before` am Ende). Die Positionen der Gewichtsstufe werden dabei
/// neu durchnummeriert; die Reihenfolge der übrigen Ordner bleibt gleich.
pub fn move_in_tag(
    conn: &mut Connection,
    tag: &str,
    folder: (&str, &str),
    weight: i64,
    before: Option<(&str, &str)>,
) -> Result<()> {
    let tx = conn.transaction()?;
    let tag_id: i64 = tx.query_row("SELECT id FROM tags WHERE name = ?1", params![tag], |row| row.get(0))?;
    tx.execute(
        "UPDATE folder_tags SET weight = ?4 WHERE artist = ?1 AND title = ?2 AND tag_id = ?3",
        params![folder.0, folder.1, tag_id, weight],
    )?;

    // Übrige Ordner dieser Gewichtsstufe in ihrer bisherigen Reihenfolge
    let mut group = tx
        .prepare(&format!(
            "SELECT ft.artist, ft.title FROM folder_tags ft \
             WHERE ft.tag_id = ?1 AND ft.weight = ?2 AND NOT (ft.artist = ?3 AND ft.title = ?4) \
             ORDER BY {TAGGED_ORDER}"
        ))?
        .query_map(params![tag_id, weight, folder.0, folder.1], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>>>()?;
    let index = before
        .and_then(|(a, t)| group.iter().position(|(ga, gt)| ga == a && gt == t))
        .unwrap_or(group.len());
    group.insert(index, (folder.0.to_string(), folder.1.to_string()));

    {
        let mut update = tx.prepare(
            "UPDATE folder_tags SET position = ?1 WHERE tag_id = ?2 AND artist = ?3 AND title = ?4",
        )?;
        for (position, (artist, title)) in group.iter().enumerate() {
            update.execute(params![position as i64, tag_id, artist, title])?;
        }
    }
    tx.commit()
}

/// Einen Ordner samt Bildern löschen (Bilddaten und Tag-Zuordnungen über ON DELETE CASCADE).
/// Andere Titel desselben Künstlers bleiben erhalten. Gibt die Anzahl gelöschter Bilder zurück.
pub fn delete(conn: &mut Connection, artist: &str, title: &str) -> Result<usize> {
    let tx = conn.transaction()?;
    let deleted = tx.execute(
        "DELETE FROM images WHERE artist = ?1 AND title = ?2",
        params![artist, title],
    )?;
    tx.execute(
        "DELETE FROM folders WHERE artist = ?1 AND title = ?2",
        params![artist, title],
    )?;
    tx.commit()?;

    // Frei gewordenen Platz sofort zurückgeben, damit die Datei schrumpft
    incremental_vacuum(conn)?;
    Ok(deleted)
}

/// Natürlicher Vergleich wie im Frontend: „bild (2)“ vor „bild (10)“, ohne Groß-/Kleinschreibung
pub(super) fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    loop {
        let ordering = match (a.peek().copied(), b.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let (x, y) = (take_digits(&mut a), take_digits(&mut b));
                let (x, y) = (x.trim_start_matches('0'), y.trim_start_matches('0'));
                x.len().cmp(&y.len()).then_with(|| x.cmp(y))
            }
            (Some(x), Some(y)) => {
                a.next();
                b.next();
                x.to_lowercase().cmp(y.to_lowercase())
            }
        };
        if ordering.is_ne() {
            return ordering;
        }
    }
}

fn take_digits(chars: &mut std::iter::Peekable<std::str::Chars>) -> String {
    let mut digits = String::new();
    while let Some(&c) = chars.peek() {
        if !c.is_ascii_digit() {
            break;
        }
        digits.push(c);
        chars.next();
    }
    digits
}
