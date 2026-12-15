import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { InvokeArgs, convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { compareFileNames } from '../utils/image-file.utils';
import { GalleryImage } from './image-view.service';

export interface ImageRecord {
  id: number;
  artist: string;
  title: string;
  fileName: string;
  addedAt: string;
  width: number | null;
  height: number | null;
  fileSize: number | null;
  contentHash: string;
}

/** Ordner in der Datenbank: eindeutig über Künstler + Titel */
export interface Folder {
  artist: string;
  title: string;
}

/** Ordner mit Tags, Bildanzahl und Titelbild (für die Ordnerauswahl) */
export interface FolderSummary extends Folder {
  tags: string[];
  imageCount: number;
  /** Inhalts-Hash des ersten Bildes, wie es die Galerie zeigt */
  coverHash: string | null;
  /** Gewicht des abgefragten Tags (Tag-Galerie), des stärksten Tags (Künstler-Galerie) oder
   *  Summe der gesuchten Tags (Tag-Suche) */
  weight: number | null;
  /** Galerie oder Manga-Werk (mit Kapiteln) */
  kind: FolderKind;
}

export type FolderKind = 'gallery' | 'manga';

/** Manga-Werk für die Übersicht: Titelbild, Kapitel und Lesestand */
export interface MangaSummary extends Folder {
  tags: string[];
  /** Erste Seite des ersten Kapitels */
  coverHash: string | null;
  chapterCount: number;
  pageCount: number;
  /** Zu Ende gelesene Kapitel */
  finishedCount: number;
  /** Zuletzt gelesenes Kapitel */
  lastChapter: string | null;
  /** Zeitpunkt des letzten Lesens (UTC, „JJJJ-MM-TT HH:MM:SS“) */
  lastReadAt: string | null;
  /** Zeitpunkt des Anlegens (UTC) */
  createdAt: string;
  /** Gewicht 1–10 in der Übersicht (höchstes zuerst) */
  weight: number;
  /** Position innerhalb des Gewichts (Drag & Drop); null = noch nicht einsortiert */
  position: number | null;
}

/** Kapitel eines Werks mit Seitenzahl und Lesestand */
export interface ChapterInfo {
  id: number;
  name: string;
  number: number | null;
  pageCount: number;
  /** Erste Seite */
  coverHash: string | null;
  /** Zuletzt gelesene Seite (ab 0); null = noch nicht angefangen */
  page: number | null;
  finished: boolean;
  readAt: string | null;
}

/** Ergebnis beim Löschen eines Kapitels */
export interface DeletedChapter {
  /** Gelöschte Seiten */
  pages: number;
  /** Es war das letzte Kapitel, das Werk wurde mit gelöscht */
  workDeleted: boolean;
}

/** Eingelesener Werk-Ordner für den Manga-Import */
export interface MangaScan {
  /** Name des Werk-Ordners (Vorschlag für den Titel) */
  name: string;
  /** Name des übergeordneten Ordners (Vorschlag für den Künstler) */
  parentName: string;
  chapters: ScannedChapter[];
  /** Bilder direkt im Werk-Ordner neben Kapitel-Ordnern (werden nicht übernommen) */
  ignoredFiles: number;
}

export interface ScannedChapter {
  name: string;
  /** Aus dem Ordnernamen gelesene Kapitelnummer */
  number: number | null;
  files: { name: string; path: string }[];
}

/** Fester Tag der Top-Galerien: nicht lösch- oder umbenennbar, als einziger Tag begrenzt
 *  (die Grenze setzt die Datenbank durch, hier nur für die Anzeige) */
export const TOP_TAG = 'top1000';
export const TOP_TAG_LIMIT = 1000;

/** Gewichte einer Tag-Zuordnung: 1 (schwach) bis 10 (stark), Standard 5 */
export const MIN_TAG_WEIGHT = 1;
export const MAX_TAG_WEIGHT = 10;
export const DEFAULT_TAG_WEIGHT = 5;

/** Zuordnung eines Tags (per ID) zu einem Ordner mit Gewicht */
export interface FolderTag {
  id: number;
  weight: number;
}

/** Ausschnitt der Ordner mit einem bestimmten Tag */
export interface FolderPage {
  folders: FolderSummary[];
  /** Anzahl der Ordner, die das Mindestgewicht erfüllen */
  total: number;
  /** Anzahl aller Ordner mit diesem Tag */
  tagTotal: number;
}

/** Tag mit der Anzahl der Ordner, denen er zugeordnet ist */
/** Tag eines Ordners mit Name, Gewicht und Anzahl aller Ordner mit diesem Tag */
export interface NamedTag {
  name: string;
  weight: number;
  folderCount: number;
}

/** Angaben neben dem Titelbild: Tags des Ordners und Anzahl der Ordner seines Künstlers */
export interface FolderMeta {
  tags: NamedTag[];
  artistFolders: number;
}

export interface TagInfo {
  id: number;
  name: string;
  folderCount: number;
}

/** Ausschnitt der Tag-Liste für die Tags-Seite */
export interface TagPage {
  tags: TagInfo[];
  /** Anzahl der Tags, die zum Filter passen */
  total: number;
  /** Anzahl aller Tags */
  allCount: number;
  /** Anfangsbuchstaben, zu denen es Tags gibt (A–Z, „#“ für alles andere) */
  letters: string[];
}

export interface ArtistStats {
  artist: string;
  titleCount: number;
  imageCount: number;
  /** Summe der gespeicherten Bildgrößen in Byte (ohne Vorschaubilder) */
  dataSize: number;
}

/** Überblick über die Datenbank für die Info-Ansicht */
export interface DbInfo {
  path: string;
  /** Größe der Datenbankdatei in Byte */
  fileSize: number;
  artists: ArtistStats[];
}

/** Fortschritt von Export oder Import in Byte; `total` ist 0, solange die Dauer unbekannt ist
 *  (export: Datei schreiben, copy: Importdatei einlesen, check: Importdatei prüfen) */
export interface TransferProgress {
  phase: 'export' | 'copy' | 'check';
  done: number;
  total: number;
}

const TRANSFER_PROGRESS_EVENT = 'db-transfer-progress';

/** Speicherort der Datenbank */
export interface DbLocation {
  /** Datei der laufenden Datenbank */
  path: string;
  /** Ordner der laufenden Datenbank */
  dir: string;
  /** Standardordner (App-Datenverzeichnis) */
  defaultDir: string;
  /** Der Speicherort wurde schon festgelegt */
  chosen: boolean;
  /** Keine Ordner und keine eigenen Tags */
  isEmpty: boolean;
  /** Größe der Datenbankdatei in Byte */
  fileSize: number;
  /** Gewählter Ordner, der beim Start nicht erreichbar war (die App nutzt dann den Standardordner) */
  unavailable: string | null;
}

export interface SaveResult {
  id: number;
  isDuplicate: boolean;
}

/** Gespeichertes Bild mit seinem Dateinamen im neuen Ordner (Aktualisieren einer Galerie) */
export interface ImageName {
  id: number;
  fileName: string;
}

/** Ergebnis beim Aktualisieren einer Galerie aus einem neuen Ordner */
export interface ReplacedImages {
  /** Bilder der Galerie danach */
  count: number;
  /** Entfernt, weil im neuen Ordner nicht mehr enthalten */
  removed: number;
  /** Schon in einer anderen Galerie gespeichert, daher nicht übernommen */
  foreign: number;
}

@Injectable({ providedIn: 'root' })
export class DatabaseService {
  /** Meldet, dass sich Tags oder Tag-Zuordnungen geändert haben, damit offene Ansichten
   *  (Tag-Galerien, Tags-Seite) neu laden. Alles läuft in einer App, daher genügt ein Subject. */
  readonly tagsChanged$ = new Subject<void>();
  /** Meldet geänderten Lesestand (Manga-Übersicht und Werk-Ansichten laden neu) */
  readonly readingChanged$ = new Subject<void>();

  /** Gespeicherte Bilder eines Ordners laden (ohne Binärdaten), natürlich nach Dateiname sortiert.
   *  Die ID taugt nicht als Reihenfolge, da beim Speichern mehrere Bilder parallel verarbeitet werden. */
  async getImages({ artist, title }: Folder): Promise<ImageRecord[]> {
    const records = await invoke<ImageRecord[]>('get_images', { artist, title });
    return records.sort((a, b) => compareFileNames(a.fileName, b.fileName));
  }

  /** Alle Ordner nach Künstler und Titel sortiert laden, mit Tags, Bildanzahl und Titelbild */
  getFolders(): Promise<FolderSummary[]> {
    return invoke<FolderSummary[]>('get_folders');
  }

  /** Ordner mit dem Tag `tag` und mindestens `minWeight`, höchstes Gewicht zuerst,
   *  ab `offset` höchstens `limit`, mit Titelbild und Gesamtzahlen */
  getTaggedFolders(tag: string, minWeight: number, offset: number, limit: number): Promise<FolderPage> {
    return invoke<FolderPage>('get_tagged_folders', { tag, minWeight, offset, limit });
  }

  /** Tag-Suche: Ordner mit allen `tags` (weitere erlaubt), höchste Summe ihrer Gewichte zuerst
   *  (`weight` ist die Summe), ab `offset` höchstens `limit` */
  searchFolders(tags: string[], offset: number, limit: number): Promise<FolderPage> {
    return invoke<FolderPage>('search_folders', { tags, offset, limit });
  }

  /** Alle Ordner eines Künstlers unabhängig von den Tags; `weight` ist das des stärksten Tags,
   *  höchstes zuerst (Ordner ohne Tags am Ende) */
  getArtistFolders(artist: string): Promise<FolderSummary[]> {
    return invoke<FolderSummary[]>('get_artist_folders', { artist });
  }

  // ---- Mangas ----

  /** Alle Manga-Werke mit Tags, Titelbild, Kapiteln und Lesestand */
  getMangaWorks(): Promise<MangaSummary[]> {
    return invoke<MangaSummary[]>('get_manga_works');
  }

  /** Gewicht eines Werks in der Manga-Übersicht setzen (1–10); es steht danach am Ende seiner Stufe */
  setMangaWeight({ artist, title }: Folder, weight: number): Promise<void> {
    return invoke<void>('set_manga_weight', { artist, title, weight });
  }

  /** Werk in der Manga-Übersicht verschieben: bekommt `weight` und steht direkt vor `before`
   *  (ohne `before` am Ende seiner Gewichtsstufe) */
  moveManga({ artist, title }: Folder, weight: number, before: Folder | null): Promise<void> {
    return invoke<void>('move_manga', {
      artist,
      title,
      weight,
      beforeArtist: before?.artist ?? null,
      beforeTitle: before?.title ?? null,
    });
  }

  /** Kapitel eines Werks in Lesereihenfolge mit Seitenzahl und Lesestand */
  getMangaChapters({ artist, title }: Folder): Promise<ChapterInfo[]> {
    return invoke<ChapterInfo[]>('get_manga_chapters', { artist, title });
  }

  /** Seiten eines Kapitels, natürlich nach Dateiname sortiert */
  async getChapterImages(chapterId: number): Promise<ImageRecord[]> {
    const records = await invoke<ImageRecord[]>('get_chapter_images', { chapterId });
    return records.sort((a, b) => compareFileNames(a.fileName, b.fileName));
  }

  /** Lesestand eines Kapitels speichern (zuletzt gezeigte Seite ab 0, zu Ende gelesen) */
  async setChapterProgress(chapterId: number, page: number, finished: boolean): Promise<void> {
    await invoke<void>('set_chapter_progress', { chapterId, page, finished });
    this.readingChanged$.next();
  }

  /** Kapitel wieder als ungelesen markieren */
  async resetChapterProgress(chapterId: number): Promise<void> {
    await invoke<void>('reset_chapter_progress', { chapterId });
    this.readingChanged$.next();
  }

  /** Ganzes Werk wieder als ungelesen markieren */
  async resetWorkProgress({ artist, title }: Folder): Promise<void> {
    await invoke<void>('reset_work_progress', { artist, title });
    this.readingChanged$.next();
  }

  /** Ganzes Werk als gelesen markieren */
  async markWorkRead({ artist, title }: Folder): Promise<void> {
    await invoke<void>('mark_work_read', { artist, title });
    this.readingChanged$.next();
  }

  /** Kapitel samt Seiten löschen; war es das letzte, wird das Werk mit gelöscht */
  deleteChapter(chapterId: number): Promise<DeletedChapter> {
    return this.changeTags<DeletedChapter>('delete_chapter', { chapterId });
  }

  /** Werk-Ordner einlesen: Kapitel-Ordner mit ihren Bilddateien (noch nichts gespeichert) */
  scanMangaFolder(path: string): Promise<MangaScan> {
    return invoke<MangaScan>('scan_manga_folder', { path });
  }

  /** Seite aufbereiten und in ein Kapitel des Werks speichern (Werk und Kapitel werden bei Bedarf angelegt) */
  saveMangaPage(
    { artist, title }: Folder,
    chapter: string,
    chapterNumber: number | null,
    fileName: string,
    path: string,
  ): Promise<SaveResult> {
    return invoke<SaveResult>('save_manga_page', { artist, title, chapter, chapterNumber, fileName, path });
  }

  /** Reihenfolge der Künstler-Galerie speichern (Titel in neuer Reihenfolge) */
  reorderArtistFolders(artist: string, titles: string[]): Promise<void> {
    return this.changeTags<void>('reorder_artist_folders', { artist, titles });
  }

  /** Bis zu `limit` zufällige Ordner mit mindestens einem Tag (Startseite) */
  getRandomFolders(limit: number): Promise<FolderSummary[]> {
    return invoke<FolderSummary[]>('get_random_folders', { limit });
  }

  /** Ordner in der Tag-Galerie verschieben: bekommt `weight` und steht direkt vor `before`
   *  (ohne `before` am Ende seiner Gewichtsstufe) */
  moveTaggedFolder(tag: string, { artist, title }: Folder, weight: number, before: Folder | null): Promise<void> {
    return this.changeTags<void>('move_tagged_folder', {
      tag,
      artist,
      title,
      weight,
      beforeArtist: before?.artist ?? null,
      beforeTitle: before?.title ?? null,
    });
  }

  /** Alle vorhandenen Tags alphabetisch laden, mit Anzahl der zugeordneten Ordner */
  getTags(): Promise<TagInfo[]> {
    return invoke<TagInfo[]>('get_tags');
  }

  /** Tags nach Anfangsbuchstabe (null = alle) und/oder Suchtext gefiltert, ab `offset`;
   *  ohne `limit` alle Treffer */
  getTagsPage(letter: string | null, search: string, offset: number, limit?: number): Promise<TagPage> {
    return invoke<TagPage>('get_tags_page', { letter, search: search || null, offset, limit: limit ?? null });
  }

  /** Neuen Tag anlegen; `false`, wenn es ihn bereits gibt (ohne Groß-/Kleinschreibung) */
  addTag(name: string): Promise<boolean> {
    return this.changeTags<boolean>('add_tag', { name });
  }

  /** Tag umbenennen; gibt es den neuen Namen schon, werden beide Tags zusammengeführt */
  renameTag(id: number, name: string): Promise<void> {
    return this.changeTags<void>('rename_tag', { id, name });
  }

  /** Tag löschen; er wird dabei auch von allen Ordnern entfernt */
  deleteTag(id: number): Promise<void> {
    return this.changeTags<void>('delete_tag', { id });
  }

  /** Tags einem Ordner zuordnen; unbekannte werden angelegt, vorhandene bleiben */
  addFolderTags({ artist, title }: Folder, tags: string[]): Promise<void> {
    return this.changeTags<void>('add_folder_tags', { artist, title, tags });
  }

  /** Tags eines Ordners (per ID) mit ihrem Gewicht */
  getFolderTags({ artist, title }: Folder): Promise<FolderTag[]> {
    return invoke<FolderTag[]>('get_folder_tags', { artist, title });
  }

  /** Tags eines Ordners (höchstes Gewicht zuerst) mit Ordneranzahl je Tag, dazu die Anzahl der
   *  Ordner seines Künstlers */
  getFolderMeta({ artist, title }: Folder): Promise<FolderMeta> {
    return invoke<FolderMeta>('get_folder_meta', { artist, title });
  }

  /** Tags eines Ordners durch die angegebenen vorhandenen Tags mit Gewicht ersetzen */
  setFolderTags({ artist, title }: Folder, tags: FolderTag[]): Promise<void> {
    return this.changeTags<void>('set_folder_tags', { artist, title, tags });
  }

  /** Bilddatei von `path` im Backend komprimieren und in den Ordner Künstler+Titel speichern */
  saveImage(artist: string, title: string, fileName: string, path: string): Promise<SaveResult> {
    return invoke<SaveResult>('save_image', { artist, title, fileName, path });
  }

  /** Bilder eines abgebrochenen Speichervorgangs verwerfen (IDs neu gespeicherter Bilder);
   *  ein dadurch leerer, neuer Ordner wird mit entfernt. Liefert die Anzahl verworfener Bilder. */
  discardImages({ artist, title }: Folder, ids: number[]): Promise<number> {
    return invoke<number>('discard_images', { artist, title, ids });
  }

  /** Galerie auf den Inhalt eines neuen Ordners bringen, nachdem dessen Bilder mit `saveImage`
   *  gespeichert wurden: Bilder bekommen ihren neuen Namen, nicht mehr enthaltene werden entfernt.
   *  Künstler, Titel und Tags bleiben. */
  replaceFolderImages({ artist, title }: Folder, entries: ImageName[]): Promise<ReplacedImages> {
    return this.changeTags<ReplacedImages>('replace_folder_images', { artist, title, entries });
  }

  /** Einen Ordner samt Bildern aus der Datenbank löschen; liefert die Anzahl gelöschter Bilder */
  deleteFolder({ artist, title }: Folder): Promise<number> {
    return this.changeTags<number>('delete_folder', { artist, title });
  }

  /** Speicherort, Dateigröße und Kennzahlen pro Künstler */
  getDbInfo(): Promise<DbInfo> {
    return invoke<DbInfo>('get_db_info');
  }

  /** Gesamte Datenbank leeren (alle Ordner, Bilder und Tags) */
  clearDatabase(): Promise<void> {
    return this.changeTags<void>('clear_database');
  }

  /** Gesamten Inhalt als eigenständige Datei nach `path` exportieren; liefert deren Größe in Byte.
   *  `onProgress` läuft außerhalb der Angular-Zone (Tauri-Event). */
  exportDatabase(path: string, onProgress: (p: TransferProgress) => void): Promise<number> {
    return this.withTransferProgress(onProgress, () => invoke<number>('export_database', { path }));
  }

  /** Datenbank vollständig durch die Datei an `path` ersetzen (Export von einem anderen Gerät).
   *  `onProgress` läuft außerhalb der Angular-Zone (Tauri-Event). */
  importDatabase(path: string, onProgress: (p: TransferProgress) => void): Promise<void> {
    return this.withTransferProgress(onProgress, () => this.changeTags<void>('import_database', { path }));
  }

  /** Speicherort der Datenbank und ob er beim Start abgefragt werden muss */
  getDbLocation(): Promise<DbLocation> {
    return invoke<DbLocation>('get_db_location');
  }

  /** Datenbank in den Ordner `dir` legen (null = Standardordner), solange sie leer ist;
   *  eine dort vorhandene Datenbank der App wird übernommen */
  setDbLocation(dir: string | null): Promise<DbLocation> {
    return this.changeTags<DbLocation>('set_db_location', { dir });
  }

  /** Datenbank samt Inhalt in den Ordner `dir` verschieben (null = Standardordner); am alten Ort
   *  wird sie danach gelöscht. `onProgress` läuft außerhalb der Angular-Zone (Tauri-Event). */
  moveDatabase(dir: string | null, onProgress: (p: TransferProgress) => void): Promise<DbLocation> {
    return this.withTransferProgress(onProgress, () => invoke<DbLocation>('move_database', { dir }));
  }

  /** Zur vorhandenen Datenbank `path` (eine app.db) wechseln; die bisherige bleibt erhalten und
   *  die Wahl gilt auch für die nächsten Starts */
  switchDatabase(path: string): Promise<DbLocation> {
    return this.changeTags<DbLocation>('switch_database', { path });
  }

  /** Fortschritts-Events des Backends weiterreichen, solange `run` läuft */
  private async withTransferProgress<T>(
    onProgress: (p: TransferProgress) => void,
    run: () => Promise<T>,
  ): Promise<T> {
    const unlisten = await listen<TransferProgress>(TRANSFER_PROGRESS_EVENT, (e) => onProgress(e.payload));
    try {
      return await run();
    } finally {
      unlisten();
    }
  }

  /** Befehl ausführen, der Tags oder Tag-Zuordnungen ändert, und danach `tagsChanged$` melden */
  private async changeTags<T>(command: string, args?: InvokeArgs): Promise<T> {
    const result = await invoke<T>(command, args);
    this.tagsChanged$.next();
    return result;
  }

  /** Datensätze als Bilder für die Vollbildansicht (volle Größe) */
  toGalleryImages(records: ImageRecord[]): GalleryImage[] {
    return records.map((r) => ({ src: this.imageUrl(r.contentHash), name: r.fileName }));
  }

  /** URL eines gespeicherten Bildes (über seinen Inhalts-Hash) im img-Protokoll des Backends,
   *  als Vorschau oder in voller Größe */
  imageUrl(contentHash: string, thumb = false): string {
    const url = convertFileSrc(contentHash, 'img');
    return thumb ? `${url}?thumb` : url;
  }
}
