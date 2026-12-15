import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DatabaseService, Folder, ImageRecord } from '../../core/services/database.service';
import { ImageViewService } from '../../core/services/image-view.service';
import { GalleryStateService } from '../../core/services/gallery-state.service';
import { TabService } from '../../core/services/tab.service';
import { SaveJobService } from '../../core/services/save-job.service';
import { FolderSelectDialogComponent, FolderDialogData } from './folder-select-dialog/folder-select-dialog.component';
import { GalleryGridComponent } from './gallery-grid/gallery-grid.component';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/confirm-dialog/confirm-dialog.component';

/** Anzeigedauer der Bestätigung nach dem Löschen oder Aktualisieren */
const SNACKBAR_DURATION_MS = 3000;

/** Ansicht zum Auslesen persistenter Bilder aus der lokalen Datenbank – immer ein Ordner (Künstler + Titel).
 *  Das Raster zeigt Vorschaubilder, die volle Größe wird erst im Vollbild geladen. */
@Component({
  selector: 'app-gallery',
  imports: [GalleryGridComponent, LoadingHintComponent],
  templateUrl: './gallery.component.html',
})
export class GalleryComponent implements OnInit, AfterViewInit, OnDestroy {
  loading = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly imageViewService = inject(ImageViewService);
  private readonly state = inject(GalleryStateService);
  private readonly tabService = inject(TabService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly dialog = inject(MatDialog);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly saveJob = inject(SaveJobService);
  private readonly snackBar = inject(MatSnackBar);

  private sub?: Subscription;
  private destroyed = false;

  get records(): ImageRecord[] {
    return this.state.records;
  }

  get folder(): Folder | null {
    return this.state.folder;
  }

  get deleting(): boolean {
    return this.state.deleting;
  }

  /** Fehler beim Löschen oder Aktualisieren (über dem Raster angezeigt) */
  error: string | null = null;

  ngOnInit(): void {
    this.sub = this.imageViewService.openDbPicker$.subscribe(() => this.openFolderDialog());
    this.sub.add(this.imageViewService.deleteDbGallery$.subscribe(() => this.deleteFolder()));
    this.sub.add(this.imageViewService.updateDbGallery$.subscribe(() => this.updateFolder()));
  }

  ngAfterViewInit(): void {
    this.imageViewService.restoreScroll(this.el.nativeElement);
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.destroyed = true;
  }

  /** Dialog öffnen, Ordner auswählen und dessen Bilder aus der DB laden */
  async openFolderDialog(): Promise<void> {
    // Mangas haben ihre eigene Ansicht
    const folders = (await this.databaseService.getFolders()).filter((f) => f.kind === 'gallery');
    const dialogRef = this.dialog.open<FolderSelectDialogComponent, FolderDialogData, Folder>(
      FolderSelectDialogComponent,
      { data: { folders }, width: '700px', panelClass: 'wide-dialog' },
    );
    const folder = await firstValueFrom(dialogRef.afterClosed());
    if (!folder) return;
    await this.loadFromDb(folder);
  }

  async loadFromDb(folder: Folder): Promise<void> {
    this.loading = true;
    this.state.folder = folder;
    this.state.records = [];
    try {
      const records = await this.databaseService.getImages(folder);
      if (this.state.folder === folder) this.state.records = records; // sonst inzwischen anderer Ordner gewählt
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  /** Aktuell geöffneten Ordner nach Rückfrage endgültig aus der Datenbank löschen.
   *  Andere Titel desselben Künstlers bleiben erhalten. */
  async deleteFolder(): Promise<void> {
    const folder = this.folder;
    if (!folder || this.loading || this.deleting || this.saveJob.saving) return;

    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(
      ConfirmDialogComponent,
      {
        data: {
          title: 'Ordner löschen',
          message: `Alle ${this.records.length} Bilder von „${folder.title}“ (${folder.artist}) werden endgültig aus der Datenbank gelöscht.`,
          hint: `Andere Titel von ${folder.artist} bleiben erhalten.`,
          confirmLabel: 'Löschen',
        },
      },
    );
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;

    this.state.deleting = true;
    this.error = null;
    this.cdr.detectChanges();
    try {
      const deleted = await this.databaseService.deleteFolder(folder);
      this.tabService.closeFolder(folder);
      this.state.records = [];
      this.state.folder = null;
      if (this.imageViewService.source === 'db') this.imageViewService.clear();
      // Bleibt auch nach Wegnavigieren sichtbar (Snackbar liegt über allen Ansichten)
      this.snackBar.open(
        `„${folder.title}“ (${folder.artist}) gelöscht – ${deleted} ${deleted === 1 ? 'Bild' : 'Bilder'}`,
        'OK',
        { duration: SNACKBAR_DURATION_MS },
      );
    } catch (err) {
      this.error = `Löschen fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.state.deleting = false;
      this.cdr.detectChanges();
    }
  }

  /** Aktuell geöffnete Galerie durch die Bilder eines neuen lokalen Ordners ersetzen (mit Rückfrage).
   *  Künstler, Titel und Tags bleiben; unveränderte Bilder werden nicht neu komprimiert, nicht mehr
   *  enthaltene entfernt. Die Reihenfolge ergibt sich aus den Dateinamen des neuen Ordners. */
  async updateFolder(): Promise<void> {
    const folder = this.folder;
    if (!folder || this.loading || this.deleting || this.saveJob.saving) return;

    const picked = await this.imageViewService.pickImageFolder(`Neuen Ordner für „${folder.title}“ wählen`);
    if (!picked) return;
    if (picked.files.length === 0) {
      this.error = `Im Ordner „${picked.folderName}“ sind keine Bilder (JPG, PNG, WebP) – die Galerie bleibt unverändert.`;
      this.cdr.detectChanges();
      return;
    }

    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(
      ConfirmDialogComponent,
      {
        data: {
          title: 'Galerie aktualisieren',
          message:
            `Die ${this.records.length} Bilder von „${folder.title}“ (${folder.artist}) werden durch die ` +
            `${picked.files.length} Bilder aus „${picked.folderName}“ ersetzt.`,
          hint:
            'Künstler, Titel und Tags bleiben erhalten. Bilder, die im neuen Ordner fehlen, werden ' +
            'aus der Datenbank entfernt; unveränderte werden nicht neu gespeichert.',
          confirmLabel: 'Aktualisieren',
        },
      },
    );
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;

    this.error = null;
    const message = await this.saveJob.runUpdate(picked.files, picked.folderName, folder);
    if (!message) return; // abgebrochen oder Fehler: Meldung zeigt die Fortschrittsanzeige
    this.snackBar.open(message, 'OK', { duration: SNACKBAR_DURATION_MS });

    // Offene Tabs und Vollbild zeigen noch die alten Bilder
    this.tabService.closeFolder(folder);
    if (this.imageViewService.source === 'db') this.imageViewService.clear();
    // Neu laden, sofern inzwischen kein anderer Ordner gewählt wurde (auch wenn die Ansicht
    // inzwischen verlassen wurde – der Zustand lebt im Service weiter)
    if (this.state.folder !== folder) return;
    const records = await this.databaseService.getImages(folder);
    if (this.state.folder !== folder) return;
    this.state.records = records;
    if (!this.destroyed) this.cdr.detectChanges();
  }

  openFullscreen(index: number): void {
    this.imageViewService.setImages(this.databaseService.toGalleryImages(this.records), 'db');
    this.imageViewService.select(index);
    this.router.navigate(['/fullscreen']);
  }

  openInNewTab(index: number): void {
    if (this.folder) this.tabService.open(this.folder, this.records, index);
  }
}
