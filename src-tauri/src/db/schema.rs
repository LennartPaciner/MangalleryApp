//! Schema und Migrationen. Eine neue Datenbank durchläuft dieselben Schritte wie eine
//! bestehende (ab Version 5), daher gibt es für jede Schema-Änderung genau eine Stelle.

use rusqlite::{Connection, Result};

use super::{DEFAULT_TAG_WEIGHT, TOP_TAG, TOP_TAG_LIMIT};

/// Aktuelle Schema-Version (Stand nach `migrate`); bei jedem neuen Migrationsschritt mitziehen.
/// Der Import lehnt Dateien mit höherer Version ab, da diese App deren Schema nicht kennt.
pub const VERSION: i32 = 13;

/// Älteste Version, deren Daten `migrate` übernimmt (davor werden die Tabellen neu angelegt)
pub const MIN_KEPT_VERSION: i32 = 5;

/// Tags als eigene Tabelle, Ordner verweisen per Fremdschlüssel darauf (Stand Version 6;
/// Gewicht und Position kommen später dazu). Groß-/Kleinschreibung zählt bei Tags nicht.
const TAG_TABLES: &str = "
    CREATE TABLE tags (
        id    INTEGER PRIMARY KEY,
        name  TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
    CREATE TABLE folder_tags (
        artist  TEXT    NOT NULL,
        title   TEXT    NOT NULL,
        tag_id  INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (artist, title, tag_id),
        FOREIGN KEY (artist, title) REFERENCES folders(artist, title) ON DELETE CASCADE
    );
    CREATE INDEX idx_folder_tags_tag ON folder_tags (tag_id);
";

/// Schutz des Top-Tags direkt in der Datenbank, damit er für jeden Weg gilt
/// (Speichern, Tags bearbeiten, Zusammenführen). Ein bereits zugeordneter Ordner zählt nicht doppelt.
fn top_tag_triggers() -> String {
    format!(
        "
        CREATE TRIGGER top_tag_no_delete BEFORE DELETE ON tags
        WHEN OLD.name = '{TOP_TAG}'
        BEGIN SELECT RAISE(ABORT, 'Der Tag „{TOP_TAG}“ kann nicht gelöscht werden'); END;

        CREATE TRIGGER top_tag_no_rename BEFORE UPDATE OF name ON tags
        WHEN OLD.name = '{TOP_TAG}'
        BEGIN SELECT RAISE(ABORT, 'Der Tag „{TOP_TAG}“ kann nicht umbenannt werden'); END;

        CREATE TRIGGER top_tag_limit_insert BEFORE INSERT ON folder_tags
        WHEN NEW.tag_id = (SELECT id FROM tags WHERE name = '{TOP_TAG}')
         AND NOT EXISTS (SELECT 1 FROM folder_tags
                         WHERE artist = NEW.artist AND title = NEW.title AND tag_id = NEW.tag_id)
         AND (SELECT COUNT(*) FROM folder_tags WHERE tag_id = NEW.tag_id) >= {TOP_TAG_LIMIT}
        BEGIN SELECT RAISE(ABORT, 'Der Tag „{TOP_TAG}“ ist bereits {TOP_TAG_LIMIT} Ordnern zugeordnet'); END;

        CREATE TRIGGER top_tag_limit_update BEFORE UPDATE OF tag_id ON folder_tags
        WHEN NEW.tag_id = (SELECT id FROM tags WHERE name = '{TOP_TAG}')
         AND NOT EXISTS (SELECT 1 FROM folder_tags
                         WHERE artist = NEW.artist AND title = NEW.title AND tag_id = NEW.tag_id)
         AND (SELECT COUNT(*) FROM folder_tags WHERE tag_id = NEW.tag_id) >= {TOP_TAG_LIMIT}
        BEGIN SELECT RAISE(ABORT, 'Der Tag „{TOP_TAG}“ ist bereits {TOP_TAG_LIMIT} Ordnern zugeordnet'); END;
        "
    )
}

/// Bringt das Schema auf den aktuellen Stand (Version 13):
/// Bilder sind Ordnern (folders, Primary Key Künstler + Titel, optional mit Position in der
/// Künstler-Galerie) zugeordnet, Ordner haben gewichtete Tags (1–10, dazu optional eine per
/// Drag & Drop festgelegte Position innerhalb des Gewichts; der Top-Tag ist per Trigger
/// geschützt); die Bilddaten liegen getrennt in image_data. Ordner sind Galerien oder
/// Manga-Werke (mit Gewicht und Position in der Manga-Übersicht); deren Bilder gehören zusätzlich
/// zu Kapiteln (chapters, Lesestand in chapter_reads).
pub fn migrate(conn: &Connection) -> Result<()> {
    let version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    if version < MIN_KEPT_VERSION {
        create_base_tables(conn)?;
    }
    if version < 6 {
        // 5 → 6: Tags pro Ordner (bei bestehenden Daten statt ungenutzter Freitext-Spalte pro Bild)
        let drop_old_column = if version == 5 { "ALTER TABLE images DROP COLUMN tags;" } else { "" };
        conn.execute_batch(&format!(
            "
            BEGIN;
            {drop_old_column}
            {TAG_TABLES}
            PRAGMA user_version = 6;
            COMMIT;
            "
        ))?;
    }
    if version < 7 {
        // 6 → 7: Schutz und Höchstzahl für den Top-Tag
        conn.execute_batch(&format!(
            "
            BEGIN;
            {top_triggers}
            PRAGMA user_version = 7;
            COMMIT;
            ",
            top_triggers = top_tag_triggers(),
        ))?;
    }
    if version < 8 {
        // 7 → 8: Gewicht 1–10 pro Zuordnung Ordner ↔ Tag; bestehende Zuordnungen bekommen 5.
        // Der Index deckt „Ordner eines Tags nach Gewicht“ ab und ersetzt den reinen Tag-Index.
        conn.execute_batch(&format!(
            "
            BEGIN;
            ALTER TABLE folder_tags ADD COLUMN weight INTEGER NOT NULL
                DEFAULT {DEFAULT_TAG_WEIGHT} CHECK (weight BETWEEN 1 AND 10);
            DROP INDEX IF EXISTS idx_folder_tags_tag;
            CREATE INDEX idx_folder_tags_weight ON folder_tags (tag_id, weight DESC);
            PRAGMA user_version = 8;
            COMMIT;
            "
        ))?;
    }
    if version < 9 {
        // 8 → 9: Position innerhalb einer Gewichtsstufe, damit per Drag & Drop festgelegte
        // Reihenfolgen erhalten bleiben (vorher bei gleichem Gewicht nur alphabetisch)
        conn.execute_batch(
            "
            BEGIN;
            ALTER TABLE folder_tags ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
            DROP INDEX IF EXISTS idx_folder_tags_weight;
            CREATE INDEX idx_folder_tags_order ON folder_tags (tag_id, weight DESC, position);
            PRAGMA user_version = 9;
            COMMIT;
            ",
        )?;
    }
    if version < 10 {
        // 9 → 10: Position darf leer sein = „noch nicht sortiert“. Leere stehen innerhalb ihres
        // Gewichts hinter den sortierten (neue Ordner also am Ende) und untereinander alphabetisch.
        // Gewichtsstufen, die schon per Drag & Drop sortiert wurden, behalten ihre Reihenfolge.
        conn.execute_batch(
            "
            BEGIN;
            ALTER TABLE folder_tags ADD COLUMN sorted_position INTEGER;
            UPDATE folder_tags SET sorted_position = position
             WHERE (SELECT MAX(f.position) FROM folder_tags f
                    WHERE f.tag_id = folder_tags.tag_id AND f.weight = folder_tags.weight) > 0;
            DROP INDEX IF EXISTS idx_folder_tags_order;
            ALTER TABLE folder_tags DROP COLUMN position;
            ALTER TABLE folder_tags RENAME COLUMN sorted_position TO position;
            CREATE INDEX idx_folder_tags_order ON folder_tags (tag_id, weight DESC, position);
            PRAGMA user_version = 10;
            COMMIT;
            ",
        )?;
    }
    if version < 11 {
        // 10 → 11: Position eines Ordners in der Künstler-Galerie, per Drag & Drop festgelegt.
        // Leer = noch nicht sortiert: steht hinter den sortierten, nach höchstem Tag-Gewicht.
        conn.execute_batch(
            "
            BEGIN;
            ALTER TABLE folders ADD COLUMN artist_position INTEGER;
            PRAGMA user_version = 11;
            COMMIT;
            ",
        )?;
    }
    if version < 12 {
        // 11 → 12: Mangas. Ein Werk ist ein Ordner der Art „manga“ (Künstler + Werktitel), seine
        // Seiten gehören zu Kapiteln. Galerien bleiben unverändert (Art „gallery“, ohne Kapitel).
        // Lesefortschritt pro Kapitel: zuletzt gelesene Seite und ob es zu Ende gelesen ist.
        conn.execute_batch(
            "
            BEGIN;
            ALTER TABLE folders ADD COLUMN kind TEXT NOT NULL DEFAULT 'gallery'
                CHECK (kind IN ('gallery', 'manga'));
            CREATE TABLE chapters (
                id      INTEGER PRIMARY KEY,
                artist  TEXT NOT NULL,
                title   TEXT NOT NULL,
                name    TEXT NOT NULL,
                number  REAL,
                UNIQUE (artist, title, name),
                FOREIGN KEY (artist, title) REFERENCES folders(artist, title) ON DELETE CASCADE
            );
            ALTER TABLE images ADD COLUMN chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE;
            CREATE INDEX idx_images_chapter ON images (chapter_id);
            CREATE TABLE chapter_reads (
                chapter_id  INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
                page        INTEGER NOT NULL,
                finished    INTEGER NOT NULL DEFAULT 0,
                read_at     TEXT NOT NULL DEFAULT (datetime('now'))
            );
            PRAGMA user_version = 12;
            COMMIT;
            ",
        )?;
    }
    if version < 13 {
        // 12 → 13: Gewicht 1–10 eines Werks in der Manga-Übersicht (wie bei Tags, Standard 5) und
        // Position innerhalb des Gewichts per Drag & Drop. Position leer = noch nicht einsortiert,
        // steht innerhalb des Gewichts dahinter.
        conn.execute_batch(&format!(
            "
            BEGIN;
            ALTER TABLE folders ADD COLUMN manga_weight INTEGER NOT NULL
                DEFAULT {DEFAULT_TAG_WEIGHT} CHECK (manga_weight BETWEEN 1 AND 10);
            ALTER TABLE folders ADD COLUMN manga_position INTEGER;
            PRAGMA user_version = 13;
            COMMIT;
            "
        ))?;
    }
    debug_assert_eq!(
        conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i32>(0))?,
        VERSION,
        "schema::VERSION passt nicht zum letzten Migrationsschritt"
    );
    Ok(())
}

/// Grundtabellen (Stand Version 5). Ältere Daten werden verworfen und die Datei verkleinert;
/// page_size und auto_vacuum greifen bei bestehenden Dateien erst durch das VACUUM.
fn create_base_tables(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        DROP TABLE IF EXISTS folder_tags;
        DROP TABLE IF EXISTS tags;
        DROP TABLE IF EXISTS image_data;
        DROP TABLE IF EXISTS images;
        DROP TABLE IF EXISTS folders;
        PRAGMA page_size = 16384;
        PRAGMA auto_vacuum = INCREMENTAL;
        VACUUM;

        CREATE TABLE folders (
            artist      TEXT NOT NULL,
            title       TEXT NOT NULL,
            created_at  TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (artist, title)
        );
        CREATE TABLE images (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            artist        TEXT    NOT NULL,
            title         TEXT    NOT NULL,
            file_name     TEXT    NOT NULL,
            added_at      TEXT    NOT NULL DEFAULT (datetime('now')),
            width         INTEGER,
            height        INTEGER,
            file_size     INTEGER,
            content_hash  TEXT    NOT NULL UNIQUE,
            FOREIGN KEY (artist, title) REFERENCES folders(artist, title)
        );
        CREATE INDEX idx_images_folder ON images (artist, title, id);
        -- Vorschau vor den vollen Daten, damit das Lesen der Vorschau diese nicht berührt
        CREATE TABLE image_data (
            image_id  INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
            mime      TEXT NOT NULL,
            thumb     BLOB NOT NULL,
            data      BLOB NOT NULL
        );
        ",
    )
}
