import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { DatabaseService } from '../../../core/services/database.service';
import { ImportChapter, MangaImportService } from '../../../core/services/manga-import.service';
import { SaveJobService } from '../../../core/services/save-job.service';
import { LoadingHintComponent } from '../../../shared/loading-hint/loading-hint.component';
import {
  SaveDialogComponent,
  SaveDialogData,
  SaveDialogResult,
} from '../../import/save-dialog/save-dialog.component';

/** Manga-Import: Werk-Ordner (Künstler → Werk → Kapitel) einlesen, Kapitel prüfen und
 *  anpassen, dann alle Seiten kapitelweise in die Datenbank speichern. Die Bilder werden nicht
 *  vorab geladen, nur die Ordnerstruktur – so bleiben auch Werke mit Tausenden Seiten schnell. */
@Component({
  selector: 'app-manga-import',
  imports: [FormsModule, RouterLink, MatButtonModule, MatCheckboxModule, MatIconModule, LoadingHintComponent],
  templateUrl: './manga-import.component.html',
  styleUrl: './manga-import.component.scss',
})
export class MangaImportComponent {
  readonly importer = inject(MangaImportService);
  readonly saveJob = inject(SaveJobService);
  private readonly databaseService = inject(DatabaseService);
  private readonly dialog = inject(MatDialog);

  /** Kapitelnamen, die unter den gewählten mehrfach vorkommen (würden zusammengelegt) */
  get duplicateNames(): Set<string> {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const c of this.importer.includedChapters) {
      const name = c.name.trim().toLowerCase();
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  }

  get allIncluded(): boolean {
    return this.importer.chapters.every((c) => c.include);
  }

  get canSave(): boolean {
    const chapters = this.importer.includedChapters;
    return (
      !this.saveJob.saving &&
      chapters.length > 0 &&
      chapters.every((c) => c.name.trim().length > 0) &&
      this.duplicateNames.size === 0
    );
  }

  isDuplicate(chapter: ImportChapter): boolean {
    return chapter.include && this.duplicateNames.has(chapter.name.trim().toLowerCase());
  }

  pick(): void {
    void this.importer.pickAndScan();
  }

  toggleAll(include: boolean): void {
    for (const c of this.importer.chapters) c.include = include;
  }

  /** Kapitelnummer aus dem Eingabefeld (Komma oder Punkt); leer = ohne Nummer */
  setNumber(chapter: ImportChapter, value: string): void {
    const parsed = Number.parseFloat(value.replace(',', '.'));
    chapter.number = Number.isFinite(parsed) ? parsed : null;
  }

  /** Künstler, Werktitel und Tags abfragen, dann alle gewählten Kapitel speichern */
  async save(): Promise<void> {
    const scan = this.importer.scan;
    if (!scan || !this.canSave) return;

    const [folders, tags] = await Promise.all([this.databaseService.getFolders(), this.databaseService.getTags()]);
    const dialogRef = this.dialog.open<SaveDialogComponent, SaveDialogData, SaveDialogResult>(SaveDialogComponent, {
      data: {
        artist: scan.parentName,
        title: scan.name,
        kind: 'manga',
        folders,
        knownTags: tags.map((t) => t.name),
      },
      width: '600px',
      panelClass: 'wide-dialog',
    });
    const target = await firstValueFrom(dialogRef.afterClosed());
    if (!target) return;

    const chapters = this.importer.includedChapters.map((c) => ({ ...c, name: c.name.trim() }));
    // Der Ordner ist übernommen; das Speichern läuft im Hintergrund mit eigener Fortschrittsanzeige
    this.importer.reset();
    await this.saveJob.runManga(chapters, target);
  }
}
