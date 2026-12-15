import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { FolderLoadProgress, GalleryImage, ImageViewService } from '../../core/services/image-view.service';
import { DatabaseService } from '../../core/services/database.service';
import { SaveJobService } from '../../core/services/save-job.service';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { SaveDialogComponent, SaveDialogData, SaveDialogResult } from './save-dialog/save-dialog.component';

/** Ansicht zum temporären Einlesen eines Bildordners mit optionaler
 *  dauerhafter Übernahme in die Datenbank. */
@Component({
  selector: 'app-import',
  imports: [MatIconModule, MatButtonModule, RouterLink, LoadingHintComponent],
  templateUrl: './import.component.html',
  styleUrl: './import.component.scss',
})
export class ImportComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly imageViewService = inject(ImageViewService);
  private readonly databaseService = inject(DatabaseService);
  private readonly router = inject(Router);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = inject(MatDialog);
  /** Speichern läuft seitenübergreifend weiter (Fortschritt und Abbrechen global) */
  readonly saveJob = inject(SaveJobService);

  private sub?: Subscription;

  get images(): GalleryImage[] {
    return this.imageViewService.images;
  }

  get loadProgress(): FolderLoadProgress | null {
    return this.imageViewService.loadProgress;
  }

  get folderName(): string {
    return this.imageViewService.folderName;
  }

  ngOnInit(): void {
    // Bilder aus der DB-Ansicht (Galerie) gehören nicht hierher – nur lokal eingelesene behalten
    if (this.imageViewService.source !== 'local') {
      this.imageViewService.clear();
    }
    this.sub = this.imageViewService.openFilePicker$.subscribe(() => this.imageViewService.pickAndLoadFolder());
  }

  ngAfterViewInit(): void {
    this.imageViewService.restoreScroll(this.el.nativeElement);
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  openFullscreen(index: number): void {
    this.imageViewService.select(index);
    this.router.navigate(['/fullscreen']);
  }

  /** Alle temporär geladenen Bilder dauerhaft in die Datenbank speichern (Komprimierung im Backend).
   *  Vorher werden Künstler + Titel als Ordner-Schlüssel und optional Tags abgefragt. */
  async saveAllToDb(): Promise<void> {
    if (this.saveJob.saving) return;

    const { images, folderName } = this.imageViewService;

    const [folders, tags] = await Promise.all([
      this.databaseService.getFolders(),
      this.databaseService.getTags(),
    ]);
    const knownTags = tags.map((t) => t.name);
    const dialogRef = this.dialog.open<SaveDialogComponent, SaveDialogData, SaveDialogResult>(
      SaveDialogComponent,
      { data: { artist: '', title: folderName, folders, knownTags }, width: '600px', panelClass: 'wide-dialog' },
    );
    const result = await firstValueFrom(dialogRef.afterClosed());
    if (!result) return; // abgebrochen

    await this.saveJob.run(images, folderName, result);
  }
}
