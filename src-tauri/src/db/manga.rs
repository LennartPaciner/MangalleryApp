//! Mangas: Werke (Ordner der Art „manga“) mit Kapiteln und Lesestand, dazu das Einlesen eines
//! Werk-Ordners für den Import (Künstler → Werk → Kapitel → Seiten)

use rusqlite::{params, Connection, OptionalExtension, Result};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

use super::folders::{natural_cmp, MANGA};
use super::models::{
    ChapterInfo, DeletedChapter, ImageRecord, MangaScan, MangaSummary, SaveResult, ScannedChapter,
    ScannedFile,
};
use crate::imaging::ProcessedImage;

/// Bildformate, die der Import übernimmt (wie im Frontend)
const IMAGE_EXTENSIONS: [&str; 4] = ["jpg", "jpeg", "png", "webp"];

/// Name des einzigen Kapitels, wenn die Seiten direkt im Werk-Ordner liegen (Oneshot)
const SINGLE_CHAPTER: &str = "Kapitel 1";

/// Wörter, nach denen die Kapitelnummer steht (längere zuerst, „kap“ steckt in „kapitel“)
const CHAPTER_KEYWORDS: [&str; 7] = ["kapitel", "chapter", "episode", "kap", "ch", "ep", "#"];

/// Reihenfolge der Kapitel: nach Nummer (Kapitel ohne Nummer dahinter), bei gleicher oder
/// fehlender Nummer nach Name in natürlicher Sortierung
pub fn chapter_cmp(a: (Option<f64>, &str), b: (Option<f64>, &str)) -> Ordering {
    let by_number = match (a.0, b.0) {
        (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(Ordering::Equal),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    };
    by_number.then_with(|| natural_cmp(a.1, b.1))
}

/// Kapitel aus der Datenbank (ohne Seiten)
struct ChapterRow {
    id: i64,
    artist: String,
    title: String,
    name: String,
    number: Option<f64>,
    page_count: i64,
    page: Option<i64>,
    finished: bool,
    read_at: Option<String>,
}

/// Kapitel mit Seitenzahl und Lesestand; `work` schränkt auf ein Werk ein, sonst alle Mangas
fn chapter_rows(conn: &Connection, work: Option<(&str, &str)>) -> Result<Vec<ChapterRow>> {
    let (artist, title) = work.unzip();
    conn.prepare(
        "SELECT c.id, c.artist, c.title, c.name, c.number, \
                (SELECT COUNT(*) FROM images i WHERE i.chapter_id = c.id), \
                r.page, COALESCE(r.finished, 0), r.read_at \
         FROM chapters c LEFT JOIN chapter_reads r ON r.chapter_id = c.id \
         WHERE (?1 IS NULL OR (c.artist = ?1 AND c.title = ?2))",
    )?
    .query_map(params![artist, title], |row| {
        Ok(ChapterRow {
            id: row.get(0)?,
            artist: row.get(1)?,
            title: row.get(2)?,
            name: row.get(3)?,
            number: row.get(4)?,
            page_count: row.get(5)?,
            page: row.get(6)?,
            finished: row.get::<_, i64>(7)? != 0,
            read_at: row.get(8)?,
        })
    })?
    .collect()
}

/// Erste Seite (natürliche Sortierung der Dateinamen) je Kapitel
fn first_pages(conn: &Connection, work: Option<(&str, &str)>) -> Result<HashMap<i64, String>> {
    let (artist, title) = work.unzip();
    let mut stmt = conn.prepare(
        "SELECT chapter_id, file_name, content_hash FROM images \
         WHERE chapter_id IS NOT NULL AND (?1 IS NULL OR (artist = ?1 AND title = ?2))",
    )?;
    let mut rows = stmt.query(params![artist, title])?;
    let mut best: HashMap<i64, (String, String)> = HashMap::new();
    while let Some(row) = rows.next()? {
        let (chapter, name, hash): (i64, String, String) = (row.get(0)?, row.get(1)?, row.get(2)?);
        match best.get(&chapter) {
            Some((current, _)) if natural_cmp(&name, current).is_ge() => {}
            _ => {
                best.insert(chapter, (name, hash));
            }
        }
    }
    Ok(best.into_iter().map(|(chapter, (_, hash))| (chapter, hash)).collect())
}

/// Titelbild eines Werks: erste Seite seines ersten Kapitels
pub fn cover(conn: &Connection, artist: &str, title: &str) -> Result<Option<String>> {
    let chapters = chapter_rows(conn, Some((artist, title)))?;
    let Some(first) = chapters.iter().min_by(|a, b| chapter_cmp((a.number, &a.name), (b.number, &b.name)))
    else {
        return Ok(None);
    };
    Ok(first_pages(conn, Some((artist, title)))?.remove(&first.id))
}

/// Alle Manga-Werke mit Tags, Titelbild, Kapiteln und Lesestand (Reihenfolge legt das Frontend fest)
pub fn works(conn: &Connection) -> Result<Vec<MangaSummary>> {
    let mut works = conn
        .prepare("SELECT artist, title, created_at, manga_weight, manga_position FROM folders WHERE kind = ?1")?
        .query_map(params![MANGA], |row| {
            Ok(MangaSummary {
                artist: row.get(0)?,
                title: row.get(1)?,
                tags: Vec::new(),
                cover_hash: None,
                chapter_count: 0,
                page_count: 0,
                finished_count: 0,
                last_chapter: None,
                last_read_at: None,
                created_at: row.get(2)?,
                weight: row.get(3)?,
                position: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>>>()?;
    let index: HashMap<(String, String), usize> = works
        .iter()
        .enumerate()
        .map(|(i, w)| ((w.artist.clone(), w.title.clone()), i))
        .collect();

    let mut stmt = conn.prepare(
        "SELECT ft.artist, ft.title, t.name FROM folder_tags ft \
         JOIN tags t ON t.id = ft.tag_id \
         JOIN folders f ON f.artist = ft.artist AND f.title = ft.title \
         WHERE f.kind = ?1 ORDER BY t.name COLLATE NOCASE",
    )?;
    let mut rows = stmt.query(params![MANGA])?;
    while let Some(row) = rows.next()? {
        if let Some(&i) = index.get(&(row.get(0)?, row.get(1)?)) {
            works[i].tags.push(row.get(2)?);
        }
    }

    // Kapitel je Werk: Zähler, zuletzt gelesenes und erstes Kapitel (für das Titelbild)
    let mut first_chapter: HashMap<usize, (Option<f64>, String, i64)> = HashMap::new();
    for chapter in chapter_rows(conn, None)? {
        let Some(&i) = index.get(&(chapter.artist.clone(), chapter.title.clone())) else { continue };
        let work = &mut works[i];
        work.chapter_count += 1;
        work.page_count += chapter.page_count;
        if chapter.finished {
            work.finished_count += 1;
        }
        if chapter.read_at.is_some() && chapter.read_at > work.last_read_at {
            work.last_read_at = chapter.read_at.clone();
            work.last_chapter = Some(chapter.name.clone());
        }
        let is_first = first_chapter.get(&i).is_none_or(|(number, name, _)| {
            chapter_cmp((chapter.number, &chapter.name), (*number, name)).is_lt()
        });
        if is_first {
            first_chapter.insert(i, (chapter.number, chapter.name, chapter.id));
        }
    }
    let mut pages = first_pages(conn, None)?;
    for (i, (_, _, chapter_id)) in first_chapter {
        works[i].cover_hash = pages.remove(&chapter_id);
    }
    Ok(works)
}

/// Reihenfolge innerhalb eines Gewichts: einsortierte nach Position, übrige dahinter (neueste zuerst)
const WEIGHT_GROUP_ORDER: &str =
    "manga_position ASC NULLS LAST, created_at DESC, title COLLATE NOCASE, artist COLLATE NOCASE";

/// Gewicht eines Werks setzen (1–10); es steht danach am Ende seiner neuen Gewichtsstufe
pub fn set_weight(conn: &Connection, artist: &str, title: &str, weight: i64) -> Result<()> {
    conn.execute(
        "UPDATE folders SET manga_weight = ?3, manga_position = NULL \
         WHERE artist = ?1 AND title = ?2 AND kind = ?4",
        params![artist, title, weight, MANGA],
    )?;
    Ok(())
}

/// Werk in der Übersicht verschieben (wie Ordner in der Tag-Galerie): es bekommt `weight` und
/// steht innerhalb dieses Gewichts direkt vor `before` (ohne `before` am Ende). Die Positionen der
/// Gewichtsstufe werden dabei neu durchnummeriert; die Reihenfolge der übrigen Werke bleibt gleich.
pub fn move_work(
    conn: &mut Connection,
    work: (&str, &str),
    weight: i64,
    before: Option<(&str, &str)>,
) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE folders SET manga_weight = ?3 WHERE artist = ?1 AND title = ?2 AND kind = ?4",
        params![work.0, work.1, weight, MANGA],
    )?;

    // Übrige Werke dieser Gewichtsstufe in ihrer bisherigen Reihenfolge
    let mut group = tx
        .prepare(&format!(
            "SELECT artist, title FROM folders \
             WHERE kind = ?1 AND manga_weight = ?2 AND NOT (artist = ?3 AND title = ?4) \
             ORDER BY {WEIGHT_GROUP_ORDER}"
        ))?
        .query_map(params![MANGA, weight, work.0, work.1], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>>>()?;
    let index = before
        .and_then(|(a, t)| group.iter().position(|(ga, gt)| ga == a && gt == t))
        .unwrap_or(group.len());
    group.insert(index, (work.0.to_string(), work.1.to_string()));

    {
        let mut update = tx.prepare(
            "UPDATE folders SET manga_position = ?1 WHERE artist = ?2 AND title = ?3 AND kind = ?4",
        )?;
        for (position, (artist, title)) in group.iter().enumerate() {
            update.execute(params![position as i64, artist, title, MANGA])?;
        }
    }
    tx.commit()
}

/// Kapitel eines Werks in Lesereihenfolge, mit Seitenzahl, erster Seite und Lesestand
pub fn chapters(conn: &Connection, artist: &str, title: &str) -> Result<Vec<ChapterInfo>> {
    let mut rows = chapter_rows(conn, Some((artist, title)))?;
    rows.sort_by(|a, b| chapter_cmp((a.number, &a.name), (b.number, &b.name)));
    let mut pages = first_pages(conn, Some((artist, title)))?;
    Ok(rows
        .into_iter()
        .map(|c| ChapterInfo {
            cover_hash: pages.remove(&c.id),
            id: c.id,
            name: c.name,
            number: c.number,
            page_count: c.page_count,
            page: c.page,
            finished: c.finished,
            read_at: c.read_at,
        })
        .collect())
}

/// Seiten eines Kapitels (ohne Binärdaten); die Reihenfolge nach Dateiname legt das Frontend fest
pub fn chapter_images(conn: &Connection, chapter_id: i64) -> Result<Vec<ImageRecord>> {
    conn.prepare(
        "SELECT id, artist, title, file_name, added_at, width, height, file_size, content_hash \
         FROM images WHERE chapter_id = ?1",
    )?
    .query_map(params![chapter_id], |row| {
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

/// Lesestand eines Kapitels speichern: zuletzt gezeigte Seite und ob es zu Ende gelesen ist
pub fn set_progress(conn: &Connection, chapter_id: i64, page: i64, finished: bool) -> Result<()> {
    conn.execute(
        "INSERT INTO chapter_reads (chapter_id, page, finished, read_at) \
         VALUES (?1, ?2, ?3, datetime('now')) \
         ON CONFLICT (chapter_id) DO UPDATE SET \
            page = excluded.page, finished = excluded.finished, read_at = excluded.read_at",
        params![chapter_id, page, finished],
    )?;
    Ok(())
}

/// Kapitel wieder als ungelesen markieren
pub fn reset_progress(conn: &Connection, chapter_id: i64) -> Result<()> {
    conn.execute("DELETE FROM chapter_reads WHERE chapter_id = ?1", params![chapter_id])?;
    Ok(())
}

/// Ganzes Werk wieder als ungelesen markieren (Lesestand aller Kapitel entfernen)
pub fn reset_work_progress(conn: &Connection, artist: &str, title: &str) -> Result<()> {
    conn.execute(
        "DELETE FROM chapter_reads WHERE chapter_id IN \
         (SELECT id FROM chapters WHERE artist = ?1 AND title = ?2)",
        params![artist, title],
    )?;
    Ok(())
}

/// Ganzes Werk als gelesen markieren: alle noch nicht beendeten Kapitel auf ihre letzte Seite.
/// Bereits gelesene behalten ihren Zeitpunkt.
pub fn mark_work_read(conn: &Connection, artist: &str, title: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO chapter_reads (chapter_id, page, finished, read_at) \
         SELECT c.id, MAX((SELECT COUNT(*) FROM images i WHERE i.chapter_id = c.id) - 1, 0), 1, datetime('now') \
         FROM chapters c LEFT JOIN chapter_reads r ON r.chapter_id = c.id \
         WHERE c.artist = ?1 AND c.title = ?2 AND COALESCE(r.finished, 0) = 0 \
         ON CONFLICT (chapter_id) DO UPDATE SET \
            page = excluded.page, finished = 1, read_at = excluded.read_at",
        params![artist, title],
    )?;
    Ok(())
}

/// Kapitel samt Seiten löschen (Bilddaten und Lesestand über ON DELETE CASCADE). War es das
/// letzte Kapitel, wird das Werk mit gelöscht, statt leer stehen zu bleiben.
pub fn delete_chapter(conn: &mut Connection, chapter_id: i64) -> Result<DeletedChapter> {
    let tx = conn.transaction()?;
    let (artist, title): (String, String) = tx.query_row(
        "SELECT artist, title FROM chapters WHERE id = ?1",
        params![chapter_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let pages = tx.execute("DELETE FROM images WHERE chapter_id = ?1", params![chapter_id])?;
    tx.execute("DELETE FROM chapters WHERE id = ?1", params![chapter_id])?;
    let work_deleted = tx.execute(
        "DELETE FROM folders WHERE artist = ?1 AND title = ?2 AND kind = ?3 \
         AND NOT EXISTS (SELECT 1 FROM chapters WHERE artist = ?1 AND title = ?2)",
        params![artist, title, MANGA],
    )? > 0;
    tx.commit()?;

    // Frei gewordenen Platz sofort zurückgeben, damit die Datei schrumpft
    super::incremental_vacuum(conn)?;
    Ok(DeletedChapter { pages, work_deleted })
}

/// Aufbereitete Seite in das Kapitel `chapter` des Werks Künstler + Titel speichern; Werk und
/// Kapitel werden bei Bedarf angelegt. Wurde derselbe Inhalt inzwischen gespeichert, wird das als
/// Duplikat gemeldet (dann wird auch kein leeres Kapitel angelegt).
pub fn insert_page(
    conn: &mut Connection,
    artist: &str,
    title: &str,
    chapter: (&str, Option<f64>),
    file_name: &str,
    hash: &str,
    image: &ProcessedImage,
) -> Result<SaveResult> {
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO folders (artist, title, kind) VALUES (?1, ?2, ?3)",
        params![artist, title, MANGA],
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO chapters (artist, title, name, number) VALUES (?1, ?2, ?3, ?4)",
        params![artist, title, chapter.0, chapter.1],
    )?;
    let chapter_id: i64 = tx.query_row(
        "SELECT id FROM chapters WHERE artist = ?1 AND title = ?2 AND name = ?3",
        params![artist, title, chapter.0],
        |row| row.get(0),
    )?;

    let inserted = tx.execute(
        "INSERT OR IGNORE INTO images \
         (artist, title, file_name, width, height, file_size, content_hash, chapter_id) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![artist, title, file_name, image.width, image.height, image.data.len(), hash, chapter_id],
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

/// Art des Ordners Künstler + Titel („gallery“ oder „manga“), falls es ihn schon gibt
pub fn kind_of(conn: &Connection, artist: &str, title: &str) -> Result<Option<String>> {
    conn.query_row(
        "SELECT kind FROM folders WHERE artist = ?1 AND title = ?2",
        params![artist, title],
        |row| row.get(0),
    )
    .optional()
}

// ---- Werk-Ordner einlesen ----

/// Werk-Ordner einlesen: seine Unterordner sind die Kapitel, deren Bilder die Seiten. Liegen nur
/// Bilder direkt im Werk-Ordner (Oneshot), werden sie ein einzelnes Kapitel. Tiefere Ebenen und
/// Unterordner ohne Bilder werden übergangen.
pub fn scan(dir: &Path) -> std::result::Result<MangaScan, String> {
    let read_error = |e: std::io::Error| format!("{}: {e}", dir.display());
    let mut chapters = Vec::new();
    let mut loose_files = Vec::new();
    for entry in fs::read_dir(dir).map_err(read_error)? {
        let entry = entry.map_err(read_error)?;
        let path = entry.path();
        if entry.file_type().map_err(read_error)?.is_dir() {
            let files = image_files(&path)?;
            if !files.is_empty() {
                let name = entry.file_name().to_string_lossy().into_owned();
                chapters.push(ScannedChapter { number: chapter_number(&name), name, files });
            }
        } else if is_image(&path) {
            loose_files.push(scanned_file(&path));
        }
    }

    let ignored_files = if chapters.is_empty() && !loose_files.is_empty() {
        loose_files.sort_by(|a, b| natural_cmp(&a.name, &b.name));
        chapters.push(ScannedChapter { name: SINGLE_CHAPTER.into(), number: Some(1.0), files: loose_files });
        0
    } else {
        loose_files.len()
    };
    chapters.sort_by(|a, b| chapter_cmp((a.number, &a.name), (b.number, &b.name)));

    let name_of = |p: Option<&Path>| {
        p.and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
    };
    Ok(MangaScan { name: name_of(Some(dir)), parent_name: name_of(dir.parent()), chapters, ignored_files })
}

/// Bilder direkt in `dir`, natürlich nach Dateiname sortiert
fn image_files(dir: &Path) -> std::result::Result<Vec<ScannedFile>, String> {
    let mut files = fs::read_dir(dir)
        .map_err(|e| format!("{}: {e}", dir.display()))?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| path.is_file() && is_image(path))
        .map(|path| scanned_file(&path))
        .collect::<Vec<_>>();
    files.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    Ok(files)
}

fn scanned_file(path: &Path) -> ScannedFile {
    ScannedFile {
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        path: path.to_string_lossy().into_owned(),
    }
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| IMAGE_EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

/// Kapitelnummer aus dem Ordnernamen: die Zahl nach einem Stichwort („Ch. 12.5“, „Kapitel 003“,
/// „Vol.2 Ch.15“, „#7“), sonst die letzte Zahl im Namen („003“, „Band 2 - 14“)
pub fn chapter_number(name: &str) -> Option<f64> {
    let lower = name.to_lowercase();
    for keyword in CHAPTER_KEYWORDS {
        let mut from = 0;
        while let Some(found) = lower[from..].find(keyword) {
            let start = from + found;
            from = start + keyword.len();
            // Nur als eigenes Wort: „ch“ in „match“ zählt nicht
            if lower[..start].chars().next_back().is_some_and(char::is_alphabetic) {
                continue;
            }
            let rest = lower[from..].trim_start_matches(['.', ' ', '_', '-', '#', ':']);
            if let Some(number) = leading_number(rest) {
                return Some(number);
            }
        }
    }
    let mut last = None;
    let mut rest = lower.as_str();
    while let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
        let (number, len) = number_at(&rest[start..]);
        last = Some(number);
        rest = &rest[start + len..];
    }
    last
}

/// Zahl am Anfang von `s` (Dezimaltrenner Punkt oder Komma)
fn leading_number(s: &str) -> Option<f64> {
    s.starts_with(|c: char| c.is_ascii_digit()).then(|| number_at(s).0)
}

/// Zahl am Anfang von `s` (beginnt mit einer Ziffer) und ihre Länge in Byte
fn number_at(s: &str) -> (f64, usize) {
    let digits = |t: &str| t.find(|c: char| !c.is_ascii_digit()).unwrap_or(t.len());
    let mut len = digits(s);
    let fraction = &s[len..];
    if fraction.starts_with(['.', ',']) && fraction[1..].starts_with(|c: char| c.is_ascii_digit()) {
        len += 1 + digits(&fraction[1..]);
    }
    (s[..len].replace(',', ".").parse().unwrap_or(0.0), len)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, folders, images};

    fn page(n: u8) -> ProcessedImage {
        ProcessedImage { mime: "image/webp", data: vec![n], thumb: vec![n], width: 10, height: 20 }
    }

    /// Frisch migrierte Datenbank in einer Temp-Datei
    fn test_db(name: &str) -> (Connection, std::path::PathBuf) {
        let path = std::env::temp_dir().join(format!("manga-test-{name}-{}.db", std::process::id()));
        let _ = db::remove_files(&path);
        (db::open(&path).unwrap(), path)
    }

    #[test]
    fn stores_works_chapters_and_progress() {
        let (mut conn, path) = test_db("works");
        let save = |conn: &mut Connection, chapter: (&str, Option<f64>), file: &str, n: u8| {
            insert_page(conn, "Autor", "Werk", chapter, file, &format!("hash{n}"), &page(n)).unwrap()
        };
        save(&mut conn, ("Ch. 10", Some(10.0)), "002", 1);
        save(&mut conn, ("Ch. 10", Some(10.0)), "001", 2);
        save(&mut conn, ("Ch. 2", Some(2.0)), "001", 3);
        save(&mut conn, ("Extra", None), "001", 4);
        // Gleicher Inhalt: Duplikat, kein neues Kapitel
        assert!(save(&mut conn, ("Leer", None), "001", 4).is_duplicate);
        images::insert(&mut conn, "Autor", "Galerie", "bild", "hash9", &page(9)).unwrap();

        let chapters = chapters(&conn, "Autor", "Werk").unwrap();
        let names: Vec<&str> = chapters.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["Ch. 2", "Ch. 10", "Extra"]);
        assert_eq!(chapters[1].page_count, 2);
        assert_eq!(chapters[1].cover_hash.as_deref(), Some("hash2"));
        assert_eq!(chapter_images(&conn, chapters[1].id).unwrap().len(), 2);

        set_progress(&conn, chapters[0].id, 0, true).unwrap();
        set_progress(&conn, chapters[1].id, 1, false).unwrap();
        let works = works(&conn).unwrap();
        assert_eq!(works.len(), 1);
        let work = &works[0];
        assert_eq!((work.chapter_count, work.page_count, work.finished_count), (3, 4, 1));
        assert_eq!(work.cover_hash.as_deref(), Some("hash3"));
        assert!(work.last_chapter.is_some());

        // Tag-Zahlen (Tags-Seite, Tags neben dem Titelbild) zählen nur Galerien
        let tag = vec!["fantasy".to_string()];
        crate::db::tags::add_to_folder(&mut conn, "Autor", "Werk", &tag).unwrap();
        crate::db::tags::add_to_folder(&mut conn, "Autor", "Galerie", &tag).unwrap();
        let fantasy = crate::db::tags::all(&conn).unwrap().into_iter().find(|t| t.name == "fantasy").unwrap();
        assert_eq!(fantasy.folder_count, 1);
        let named = crate::db::tags::named_of_folder(&conn, "Autor", "Werk").unwrap();
        assert_eq!(named[0].folder_count, 1);

        // Galerie-Ansichten zeigen nur Galerien, die Künstler-Galerie beide mit ihrer Art
        let by_artist = folders::by_artist(&conn, "Autor").unwrap();
        let kinds: Vec<(&str, &str)> = by_artist.iter().map(|f| (f.title.as_str(), f.kind.as_str())).collect();
        assert!(kinds.contains(&("Werk", "manga")) && kinds.contains(&("Galerie", "gallery")));
        assert_eq!(by_artist.iter().find(|f| f.kind == "manga").unwrap().cover_hash.as_deref(), Some("hash3"));
        assert_eq!(kind_of(&conn, "Autor", "Werk").unwrap().as_deref(), Some("manga"));

        // Ganzes Werk ungelesen: kein Lesestand mehr, Kapitel bleiben
        reset_work_progress(&conn, "Autor", "Werk").unwrap();
        assert!(super::chapters(&conn, "Autor", "Werk").unwrap().iter().all(|c| c.page.is_none() && !c.finished));
        set_progress(&conn, chapters[0].id, 0, true).unwrap();

        // Ganzes Werk gelesen: alle Kapitel beendet, auf ihrer letzten Seite
        set_progress(&conn, chapters[1].id, 0, false).unwrap();
        mark_work_read(&conn, "Autor", "Werk").unwrap();
        let read = super::chapters(&conn, "Autor", "Werk").unwrap();
        assert!(read.iter().all(|c| c.finished && c.page == Some(c.page_count - 1)));
        reset_work_progress(&conn, "Autor", "Werk").unwrap();
        set_progress(&conn, chapters[0].id, 0, true).unwrap();

        // Verwerfen entfernt leere Kapitel, Löschen das ganze Werk samt Lesestand
        let extra = chapter_images(&conn, chapters[2].id).unwrap()[0].id;
        images::discard(&mut conn, "Autor", "Werk", &[extra]).unwrap();
        assert_eq!(super::chapters(&conn, "Autor", "Werk").unwrap().len(), 2);
        folders::delete(&mut conn, "Autor", "Werk").unwrap();
        assert!(super::works(&conn).unwrap().is_empty());
        let reads: i64 = conn.query_row("SELECT COUNT(*) FROM chapter_reads", [], |r| r.get(0)).unwrap();
        assert_eq!(reads, 0);

        drop(conn);
        let _ = db::remove_files(&path);
    }

    #[test]
    fn deletes_chapters_and_last_one_with_work() {
        let (mut conn, path) = test_db("delete");
        insert_page(&mut conn, "Autor", "Werk", ("Ch. 1", Some(1.0)), "001", "h1", &page(1)).unwrap();
        insert_page(&mut conn, "Autor", "Werk", ("Ch. 1", Some(1.0)), "002", "h2", &page(2)).unwrap();
        insert_page(&mut conn, "Autor", "Werk", ("Ch. 2", Some(2.0)), "001", "h3", &page(3)).unwrap();
        let ids: Vec<i64> = chapters(&conn, "Autor", "Werk").unwrap().iter().map(|c| c.id).collect();
        set_progress(&conn, ids[0], 1, true).unwrap();

        let first = delete_chapter(&mut conn, ids[0]).unwrap();
        assert_eq!((first.pages, first.work_deleted), (2, false));
        assert_eq!(chapters(&conn, "Autor", "Werk").unwrap().len(), 1);
        let leftovers: i64 = conn
            .query_row("SELECT (SELECT COUNT(*) FROM image_data) + (SELECT COUNT(*) FROM chapter_reads)", [], |r| r.get(0))
            .unwrap();
        assert_eq!(leftovers, 1); // nur noch die Seite von Kapitel 2

        let last = delete_chapter(&mut conn, ids[1]).unwrap();
        assert_eq!((last.pages, last.work_deleted), (1, true));
        assert_eq!(kind_of(&conn, "Autor", "Werk").unwrap(), None);

        drop(conn);
        let _ = db::remove_files(&path);
    }

    #[test]
    fn stores_manga_weight_and_order() {
        let (mut conn, path) = test_db("order");
        for (title, n) in [("A", 1), ("B", 2), ("C", 3)] {
            insert_page(&mut conn, "Autor", title, ("Ch. 1", Some(1.0)), "001", &format!("o{n}"), &page(n)).unwrap();
        }
        let state = |conn: &Connection| -> HashMap<String, (i64, Option<i64>)> {
            works(conn).unwrap().into_iter().map(|w| (w.title, (w.weight, w.position))).collect()
        };
        assert_eq!(state(&conn)["A"], (5, None)); // Standardgewicht wie bei Tags

        set_weight(&conn, "Autor", "B", 8).unwrap();
        assert_eq!(state(&conn)["B"], (8, None));
        assert!(set_weight(&conn, "Autor", "B", 11).is_err()); // nur 1–10

        // C übernimmt beim Verschieben das Gewicht 8 und steht vor B
        move_work(&mut conn, ("Autor", "C"), 8, Some(("Autor", "B"))).unwrap();
        let s = state(&conn);
        assert_eq!((s["C"], s["B"]), ((8, Some(0)), (8, Some(1))));
        // A ans Ende der Stufe 8
        move_work(&mut conn, ("Autor", "A"), 8, None).unwrap();
        assert_eq!(state(&conn)["A"], (8, Some(2)));

        drop(conn);
        let _ = db::remove_files(&path);
    }

    #[test]
    fn reads_chapter_numbers() {
        assert_eq!(chapter_number("Ch. 12.5"), Some(12.5));
        assert_eq!(chapter_number("Kapitel 003"), Some(3.0));
        assert_eq!(chapter_number("Vol.2 Ch.15 - Der Anfang"), Some(15.0));
        assert_eq!(chapter_number("Chapter_7"), Some(7.0));
        assert_eq!(chapter_number("#21"), Some(21.0));
        assert_eq!(chapter_number("003"), Some(3.0));
        assert_eq!(chapter_number("Band 2 - 14"), Some(14.0));
        assert_eq!(chapter_number("Kap 4,5"), Some(4.5));
        assert_eq!(chapter_number("Watch 3"), Some(3.0));
        assert_eq!(chapter_number("Extra"), None);
    }
}
