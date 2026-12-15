import { Injectable, inject } from '@angular/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { DatabaseService, MangaScan } from './database.service';
import { MangaChapterPlan } from './save-job.service';

/** Kapitel im Import: Name und Nummer lassen sich vor dem Speichern ändern, Kapitel abwählen */
export interface ImportChapter extends MangaChapterPlan {
  /** Ordnername, wie er eingelesen wurde */
  folderName: string;
  include: boolean;
}

/** Eingelesener Werk-Ordner für den Manga-Import. Bleibt beim Wechsel der Seite erhalten,
 *  bis ein anderer Ordner gewählt oder das Werk gespeichert wurde. */
@Injectable({ providedIn: 'root' })
export class MangaImportService {
  scan: MangaScan | null = null;
  chapters: ImportChapter[] = [];
  /** Erste Seite des ersten Kapitels als Vorschau (Blob-URL) */
  coverSrc: string | null = null;
  scanning = false;
  error = '';

  private readonly databaseService = inject(DatabaseService);

  get includedChapters(): ImportChapter[] {
    return this.chapters.filter((c) => c.include);
  }

  get pageCount(): number {
    return this.includedChapters.reduce((sum, c) => sum + c.files.length, 0);
  }

  /** Werk-Ordner wählen und einlesen; `false`, wenn abgebrochen */
  async pickAndScan(): Promise<boolean> {
    if (this.scanning) return false;
    const path = await open({
      directory: true,
      multiple: false,
      title: 'Werk-Ordner wählen (enthält die Kapitel-Ordner)',
    });
    if (!path) return false;

    this.scanning = true;
    this.error = '';
    try {
      const scan = await this.databaseService.scanMangaFolder(path);
      this.reset();
      this.scan = scan;
      this.chapters = scan.chapters.map((c) => ({
        name: c.name,
        folderName: c.name,
        number: c.number,
        files: c.files,
        include: true,
      }));
      if (scan.chapters.length === 0) {
        this.error = 'In diesem Ordner wurden keine Bilder gefunden – weder in Kapitel-Ordnern noch direkt darin.';
      } else {
        await this.loadCover(scan.chapters[0].files[0].path);
      }
      return true;
    } catch (err) {
      this.error = `Einlesen fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    } finally {
      this.scanning = false;
    }
  }

  /** Eingelesenen Ordner verwerfen (nach dem Speichern oder vor dem nächsten) */
  reset(): void {
    if (this.coverSrc) URL.revokeObjectURL(this.coverSrc);
    this.scan = null;
    this.chapters = [];
    this.coverSrc = null;
    this.error = '';
  }

  private async loadCover(path: string): Promise<void> {
    try {
      this.coverSrc = URL.createObjectURL(new Blob([await readFile(path)]));
    } catch {
      this.coverSrc = null; // Vorschau ist verzichtbar
    }
  }
}
