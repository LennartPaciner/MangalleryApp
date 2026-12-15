import { Injectable, inject } from '@angular/core';
import { DatabaseService, Folder, SaveResult } from './database.service';
import { GalleryImage } from './image-view.service';
import { buildFileName } from '../utils/image-file.utils';

export type SaveState = 'idle' | 'saving' | 'done' | 'cancelled' | 'error';

/** Live-Fortschritt des laufenden Speichervorgangs */
export interface SaveProgress {
  /** Verarbeitete Bilder (neu gespeichert oder bereits vorhanden) */
  done: number;
  total: number;
  duplicates: number;
}

/** Ziel des Speicherns: Ordner (Künstler + Titel) und die ihm danach zuzuordnenden Tags */
export interface SaveTarget extends Folder {
  tags: string[];
}

/** Zu speicherndes Kapitel eines Manga-Werks: Name, Nummer und Bilddateien in Lesereihenfolge */
export interface MangaChapterPlan {
  name: string;
  number: number | null;
  files: { name: string; path: string }[];
}

/** Lokale Bilddatei: Name (bestimmt die Reihenfolge) und Pfad */
export interface LocalImageFile {
  name: string;
  path: string;
}

/** Ein Bild speichern (im Backend aufbereitet) */
type SaveStep = () => Promise<SaveResult>;

/** Abschluss nach allen Bildern (Ergebnisse in Reihenfolge der Schritte); liefert die Ergebnismeldung */
type FinishStep = (results: SaveResult[], progress: SaveProgress) => Promise<string>;

const STATUS_RESET_MS = 3000;
/** Anzahl gleichzeitig im Backend verarbeiteter Bilder */
const SAVE_CONCURRENCY = 4;

/** Speichert eingelesene Bilder in die Datenbank. Läuft unabhängig von der Import-Seite weiter,
 *  damit Fortschritt und Abbrechen auf jeder Seite verfügbar bleiben. */
@Injectable({ providedIn: 'root' })
export class SaveJobService {
  state: SaveState = 'idle';
  /** Ergebnis nach Abschluss, Abbruch oder Fehler; verschwindet nach kurzer Zeit */
  message = '';
  progress: SaveProgress | null = null;
  /** Abbrechen angefordert: keine neuen Bilder mehr, laufende werden fertig und dann verworfen */
  cancelling = false;
  /** Ordner, in den gerade gespeichert wird */
  target: SaveTarget | null = null;
  /** Art des laufenden Vorgangs für die Fortschrittsanzeige */
  label = '';

  private readonly databaseService = inject(DatabaseService);
  private resetTimer?: ReturnType<typeof setTimeout>;

  get saving(): boolean {
    return this.state === 'saving';
  }

  /** Fortschritt oder Ergebnismeldung anzeigen */
  get visible(): boolean {
    return this.saving || this.message.length > 0;
  }

  /** Alle Bilder in den Ordner `target` speichern (Komprimierung im Backend), danach die Tags zuordnen */
  run(images: GalleryImage[], folderName: string, target: SaveTarget): Promise<void> {
    return this.runSteps(
      images.map(
        (image, i) => () =>
          this.databaseService.saveImage(target.artist, target.title, buildFileName(image.name, i, folderName), image.path!),
      ),
      target,
      'Speichere in Datenbank…',
      (_, progress) => this.assignTags(target, progress),
    );
  }

  /** Galerie `folder` durch die Bilder eines neuen Ordners ersetzen: neue Bilder werden gespeichert,
   *  unveränderte (gleicher Inhalt) behalten ihre Daten und bekommen nur den neuen Namen, nicht
   *  mehr enthaltene werden entfernt. Künstler, Titel und Tags bleiben. Bei Abbruch oder Fehler
   *  bleibt die Galerie wie sie war (Meldung in der Fortschrittsanzeige). Liefert nach Erfolg die
   *  Ergebnismeldung – die zeigt der Aufrufer selbst an (Snackbar), die Fortschrittsanzeige nicht –,
   *  sonst `null`. */
  async runUpdate(files: LocalImageFile[], folderName: string, folder: Folder): Promise<string | null> {
    const names = files.map((file, i) => buildFileName(file.name, i, folderName));
    let result: string | null = null;
    await this.runSteps(
      files.map((file, i) => () => this.databaseService.saveImage(folder.artist, folder.title, names[i], file.path)),
      { ...folder, tags: [] },
      'Aktualisiere Galerie…',
      async (results) => {
        const entries = results.map((r, i) => ({ id: r.id, fileName: names[i] }));
        const { count, removed, foreign } = await this.databaseService.replaceFolderImages(folder, entries);
        const added = results.filter((r) => !r.isDuplicate).length;
        const parts = [`${count} ${count === 1 ? 'Bild' : 'Bilder'}`];
        if (added > 0) parts.push(`${added} neu`);
        if (removed > 0) parts.push(`${removed} entfernt`);
        if (foreign > 0) parts.push(`${foreign} schon in anderer Galerie, übersprungen`);
        result = `„${folder.title}“ (${folder.artist}) aktualisiert – ${parts.join(', ')}`;
        return result;
      },
      { discardOnError: true, quietDone: true },
    );
    return result;
  }

  /** Alle Seiten der Kapitel in das Manga-Werk `target` speichern, danach die Tags zuordnen */
  runManga(chapters: MangaChapterPlan[], target: SaveTarget): Promise<void> {
    return this.runSteps(
      chapters.flatMap((chapter) =>
        chapter.files.map(
          (file, i) => () =>
            this.databaseService.saveMangaPage(target, chapter.name, chapter.number, buildFileName(file.name, i, ''), file.path),
        ),
      ),
      target,
      'Speichere in Datenbank…',
      (_, progress) => this.assignTags(target, progress),
    );
  }

  /** Nach dem Speichern: Tags zuordnen und Ergebnis melden */
  private async assignTags(target: SaveTarget, progress: SaveProgress): Promise<string> {
    // Erst nach den Bildern: der Ordner existiert dann sicher. Ohne Tags trotzdem melden,
    // dass sich Ordner geändert haben (z. B. für die Manga-Übersicht).
    if (target.tags.length > 0) await this.databaseService.addFolderTags(target, target.tags);
    else this.databaseService.tagsChanged$.next();
    const newCount = progress.done - progress.duplicates;
    const parts: string[] = [];
    if (newCount > 0) parts.push(`${newCount} neu gespeichert`);
    if (progress.duplicates > 0) parts.push(`${progress.duplicates} bereits vorhanden`);
    return `${target.artist} – ${target.title}: ${parts.join(', ')}`;
  }

  /** Speichert Bild für Bild (mehrere parallel), danach `finish`; beim Abbrechen wird alles bis
   *  dahin neu Gespeicherte wieder verworfen, mit `discardOnError` auch bei einem Fehler.
   *  Mit `quietDone` verschwindet die Anzeige nach Erfolg sofort (der Aufrufer meldet selbst). */
  private async runSteps(
    steps: SaveStep[],
    target: SaveTarget,
    label: string,
    finish: FinishStep,
    { discardOnError = false, quietDone = false } = {},
  ): Promise<void> {
    if (this.saving) return;

    clearTimeout(this.resetTimer);
    this.state = 'saving';
    this.message = '';
    this.cancelling = false;
    this.target = target;
    this.label = label;
    const progress: SaveProgress = { done: 0, total: steps.length, duplicates: 0 };
    this.progress = progress;
    // Neu gespeicherte Bilder, um sie beim Abbrechen wieder zu verwerfen (Duplikate gehören anderen)
    const savedIds: number[] = [];
    const results: SaveResult[] = new Array(steps.length);
    let failed = false;
    let firstError: unknown = null;

    try {
      let next = 0;
      // Mehrere Bilder parallel: das Backend komprimiert jedes in einem eigenen Thread. Fehler
      // erst nach dem Ende aller Worker werfen, damit danach keine Ergebnisse mehr eintreffen.
      const worker = async (): Promise<void> => {
        while (next < steps.length && !this.cancelling && !failed) {
          const index = next++;
          try {
            const saved = await steps[index]();
            results[index] = saved;
            if (saved.isDuplicate) progress.duplicates++;
            else savedIds.push(saved.id);
            progress.done++;
          } catch (err) {
            failed = true; // übrige Worker holen sich keine weiteren Bilder
            firstError ??= err;
          }
        }
      };
      await Promise.all(Array.from({ length: SAVE_CONCURRENCY }, worker));
      if (failed) throw firstError;

      if (this.cancelling) {
        const discarded = await this.databaseService.discardImages(target, savedIds);
        this.state = 'cancelled';
        this.message = `Abgebrochen – ${discarded} ${discarded === 1 ? 'Bild' : 'Bilder'} verworfen`;
        return;
      }

      const message = await finish(results, progress);
      this.state = quietDone ? 'idle' : 'done';
      this.message = quietDone ? '' : message;
    } catch (err) {
      this.state = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      this.message = `Fehler: ${msg.slice(0, 80)}`;
      console.error('SaveJobService.run:', err);
      if (discardOnError && savedIds.length > 0) {
        await this.databaseService.discardImages(target, savedIds).catch((e) => console.error('discardImages:', e));
      }
    } finally {
      this.progress = null;
      this.cancelling = false;
      this.resetTimer = setTimeout(() => {
        this.state = 'idle';
        this.message = '';
        this.target = null;
      }, STATUS_RESET_MS);
    }
  }

  /** Laufendes Speichern abbrechen; alle bis dahin neu gespeicherten Bilder werden verworfen */
  cancel(): void {
    if (this.saving) this.cancelling = true;
  }
}
