import { Injectable, inject } from '@angular/core';
import { DatabaseService, Folder } from './database.service';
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
  async run(images: GalleryImage[], folderName: string, target: SaveTarget): Promise<void> {
    if (this.saving) return;

    clearTimeout(this.resetTimer);
    this.state = 'saving';
    this.message = '';
    this.cancelling = false;
    this.target = target;
    const progress: SaveProgress = { done: 0, total: images.length, duplicates: 0 };
    this.progress = progress;
    // Neu gespeicherte Bilder, um sie beim Abbrechen wieder zu verwerfen (Duplikate gehören anderen)
    const savedIds: number[] = [];
    let failed = false;

    try {
      let next = 0;
      // Mehrere Bilder parallel: das Backend komprimiert jedes in einem eigenen Thread
      const worker = async (): Promise<void> => {
        while (next < images.length && !this.cancelling && !failed) {
          const i = next++;
          const fileName = buildFileName(images[i].name, i, folderName);
          const saved = await this.databaseService.saveImage(target.artist, target.title, fileName, images[i].path!);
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

      // Erst nach den Bildern: der Ordner existiert dann sicher
      if (target.tags.length > 0) await this.databaseService.addFolderTags(target, target.tags);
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
