import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { DatabaseService, Folder, ImageRecord } from '../../core/services/database.service';
import { ImageViewService } from '../../core/services/image-view.service';
import { GalleryStateService } from '../../core/services/gallery-state.service';
import { TabService } from '../../core/services/tab.service';
import { FolderSelectDialogComponent, FolderDialogData } from './folder-select-dialog/folder-select-dialog.component';
import { GalleryGridComponent } from './gallery-grid/gallery-grid.component';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/confirm-dialog/confirm-dialog.component';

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

  private sub?: Subscription;

  get records(): ImageRecord[] {
    return this.state.records;
  }

  get folder(): Folder | null {
    return this.state.folder;
  }

  ngOnInit(): void {
    this.sub = this.imageViewService.openDbPicker$.subscribe(() => this.openFolderDialog());
    this.sub.add(this.imageViewService.deleteDbGallery$.subscribe(() => this.deleteFolder()));
  }

  ngAfterViewInit(): void {
    this.imageViewService.restoreScroll(this.el.nativeElement);
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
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
    if (!folder || this.loading) return;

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

    await this.databaseService.deleteFolder(folder);
    this.tabService.closeFolder(folder);
    this.state.records = [];
    this.state.folder = null;
    if (this.imageViewService.source === 'db') this.imageViewService.clear();
    this.cdr.detectChanges();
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
