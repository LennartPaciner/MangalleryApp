//! Datenstrukturen, die ans Frontend gehen (Feldnamen dort in camelCase)

/// Repräsentiert einen Eintrag in der images-Tabelle (Metadaten, ohne Bilddaten)
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRecord {
    pub id: i64,
    pub artist: String,
    pub title: String,
    pub file_name: String,
    pub added_at: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub file_size: Option<i64>,
    pub content_hash: String,
}

/// Ergebnis beim Speichern eines Bildes
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub id: i64,
    pub is_duplicate: bool,
}

/// Gespeichertes Bild mit seinem (neuen) Dateinamen beim Aktualisieren einer Galerie
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageName {
    pub id: i64,
    pub file_name: String,
}

/// Ergebnis beim Aktualisieren einer Galerie aus einem neuen Ordner
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReplacedImages {
    /// Bilder der Galerie danach (neu gespeicherte und unverändert übernommene)
    pub count: usize,
    /// Entfernte Bilder: im neuen Ordner nicht mehr enthalten
    pub removed: usize,
    /// Schon in einer anderen Galerie gespeichert und daher nicht übernommen
    pub foreign: usize,
}

/// Ein Ordner (eindeutig über Künstler + Titel) mit Tags, Bildanzahl und Titelbild
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSummary {
    pub artist: String,
    pub title: String,
    pub tags: Vec<String>,
    pub image_count: i64,
    /// Inhalts-Hash des ersten Bildes (natürliche Sortierung, wie in der Galerie)
    pub cover_hash: Option<String>,
    /// Gewicht des abgefragten Tags (Tag-Galerie), des stärksten Tags (Künstler-Galerie) oder
    /// Summe der gesuchten Tags (Tag-Suche)
    pub weight: Option<i64>,
    /// „gallery“ oder „manga“ (Werk mit Kapiteln)
    pub kind: String,
}

/// Ein Manga-Werk für die Übersicht: Titelbild, Kapitel und Lesestand
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MangaSummary {
    pub artist: String,
    pub title: String,
    pub tags: Vec<String>,
    /// Erste Seite des ersten Kapitels
    pub cover_hash: Option<String>,
    pub chapter_count: i64,
    pub page_count: i64,
    /// Zu Ende gelesene Kapitel
    pub finished_count: i64,
    /// Zuletzt gelesenes Kapitel
    pub last_chapter: Option<String>,
    /// Zeitpunkt des letzten Lesens (UTC, „JJJJ-MM-TT HH:MM:SS“)
    pub last_read_at: Option<String>,
    /// Zeitpunkt des Anlegens (UTC)
    pub created_at: String,
    /// Gewicht 1–10 in der Übersicht (höchstes zuerst)
    pub weight: i64,
    /// Position innerhalb des Gewichts (Drag & Drop); leer = noch nicht einsortiert
    pub position: Option<i64>,
}

/// Kapitel eines Werks mit Seitenzahl und Lesestand
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChapterInfo {
    pub id: i64,
    pub name: String,
    pub number: Option<f64>,
    pub page_count: i64,
    /// Erste Seite (natürliche Sortierung)
    pub cover_hash: Option<String>,
    /// Zuletzt gelesene Seite (ab 0); leer = noch nicht angefangen
    pub page: Option<i64>,
    pub finished: bool,
    pub read_at: Option<String>,
}

/// Ergebnis beim Löschen eines Kapitels
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedChapter {
    /// Gelöschte Seiten
    pub pages: usize,
    /// Es war das letzte Kapitel, das Werk wurde mit gelöscht
    pub work_deleted: bool,
}

/// Eingelesener Werk-Ordner für den Manga-Import (noch nichts gespeichert)
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MangaScan {
    /// Name des Werk-Ordners (Vorschlag für den Titel)
    pub name: String,
    /// Name des übergeordneten Ordners (Vorschlag für den Künstler)
    pub parent_name: String,
    pub chapters: Vec<ScannedChapter>,
    /// Bilder direkt im Werk-Ordner, die neben Kapitel-Ordnern liegen und daher nicht übernommen werden
    pub ignored_files: usize,
}

/// Ein Kapitel-Ordner mit seinen Bilddateien in natürlicher Sortierung
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedChapter {
    pub name: String,
    /// Aus dem Namen gelesene Kapitelnummer (z. B. „Ch. 12.5“ → 12.5)
    pub number: Option<f64>,
    pub files: Vec<ScannedFile>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub name: String,
    pub path: String,
}

/// Ein Ausschnitt der Ordner eines Tags (Tag-Galerie)
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaggedFolders {
    pub folders: Vec<FolderSummary>,
    /// Anzahl der Ordner, die das Mindestgewicht erfüllen
    pub total: i64,
    /// Anzahl aller Ordner mit diesem Tag
    pub tag_total: i64,
}

/// Zuordnung eines Tags zu einem Ordner mit Gewicht (1–10)
#[derive(serde::Serialize, serde::Deserialize)]
pub struct TagWeight {
    pub id: i64,
    pub weight: i64,
}

/// Tag eines Ordners mit Name, Gewicht und Anzahl aller Ordner mit diesem Tag
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedTag {
    pub name: String,
    pub weight: i64,
    pub folder_count: i64,
}

/// Angaben neben dem Titelbild: Tags des Ordners und Anzahl der Ordner seines Künstlers
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderMeta {
    pub tags: Vec<NamedTag>,
    pub artist_folders: i64,
}

/// Ein Tag mit der Anzahl der Ordner, denen er zugeordnet ist
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagInfo {
    pub id: i64,
    pub name: String,
    pub folder_count: i64,
}

/// Ausschnitt der Tag-Liste für die Tags-Seite
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagPage {
    pub tags: Vec<TagInfo>,
    /// Anzahl der Tags, die zum Filter passen (für „Weitere anzeigen“)
    pub total: usize,
    /// Anzahl aller Tags
    pub all_count: usize,
    /// Anfangsbuchstaben, zu denen es Tags gibt (A–Z, „#“ für alles andere)
    pub letters: Vec<String>,
}

/// Kennzahlen eines Künstlers für die Info-Ansicht
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistStats {
    pub artist: String,
    pub title_count: i64,
    pub image_count: i64,
    /// Summe der gespeicherten Bildgrößen in Byte (ohne Vorschaubilder)
    pub data_size: i64,
}

/// Überblick über die Datenbank für die Info-Ansicht
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    pub path: String,
    /// Größe der Datenbankdatei in Byte
    pub file_size: i64,
    pub artists: Vec<ArtistStats>,
}

/// Schritt eines Exports oder Imports
#[derive(serde::Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum TransferPhase {
    /// Datenbank in die Exportdatei schreiben
    Export,
    /// Importdatei neben die Datenbank kopieren
    Copy,
    /// Importdatei prüfen (Dauer unbekannt)
    Check,
}

/// Fortschritt von Export oder Import in Byte; `total == 0`, solange die Dauer unbekannt ist
#[derive(serde::Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub phase: TransferPhase,
    pub done: u64,
    pub total: u64,
}
