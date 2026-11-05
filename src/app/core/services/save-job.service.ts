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

/** Ein Bild speichern (im Backend aufbereitet) */
type SaveStep = () => Promise<SaveResult>;

const STATUS_RESET_MS = 4000;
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
    );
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
    );
  }

  /** Speichert Bild für Bild (mehrere parallel), danach die Tags; beim Abbrechen wird alles
   *  bis dahin neu Gespeicherte wieder verworfen */
  private async runSteps(steps: SaveStep[], target: SaveTarget): Promise<void> {
    if (this.saving) return;

    clearTimeout(this.resetTimer);
    this.state = 'saving';
    this.message = '';
    this.cancelling = false;
    this.target = target;
    const progress: SaveProgress = { done: 0, total: steps.length, duplicates: 0 };
    this.progress = progress;
    // Neu gespeicherte Bilder, um sie beim Abbrechen wieder zu verwerfen (Duplikate gehören anderen)
    const savedIds: number[] = [];
    let failed = false;

    try {
      let next = 0;
      // Mehrere Bilder parallel: das Backend komprimiert jedes in einem eigenen Thread
      const worker = async (): Promise<void> => {
        while (next < steps.length && !this.cancelling && !failed) {
          const saved = await steps[next++]();
          if (saved.isDuplicate) progress.duplicates++;
          else savedIds.push(saved.id);
          progress.done++;
        }
      };
      await Promise.all(Array.from({ length: SAVE_CONCURRENCY }, worker));

      if (this.cancelling) {
        const discarded = await this.databaseService.discardImages(target, savedIds);
        this.state = 'cancelled';
        this.message = `Abgebrochen – ${discarded} ${discarded === 1 ? 'Bild' : 'Bilder'} verworfen`;
        return;
      }

      // Erst nach den Bildern: der Ordner existiert dann sicher. Ohne Tags trotzdem melden,
      // dass sich Ordner geändert haben (z. B. für die Manga-Übersicht).
      if (target.tags.length > 0) await this.databaseService.addFolderTags(target, target.tags);
      else this.databaseService.tagsChanged$.next();
      this.state = 'done';
      const newCount = progress.done - progress.duplicates;
      const parts: string[] = [];
      if (newCount > 0) parts.push(`${newCount} neu gespeichert`);
      if (progress.duplicates > 0) parts.push(`${progress.duplicates} bereits vorhanden`);
      this.message = `${target.artist} – ${target.title}: ${parts.join(', ')}`;
    } catch (err) {
      failed = true; // übrige Worker holen sich keine weiteren Bilder
      this.state = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      this.message = `Fehler: ${msg.slice(0, 80)}`;
      console.error('SaveJobService.run:', err);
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
