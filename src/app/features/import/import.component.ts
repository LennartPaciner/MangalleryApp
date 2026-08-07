import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { ImageViewService } from '../../core/services/image-view.service';
import { DatabaseService } from '../../core/services/database.service';
import { buildFileName, compressImage } from '../../core/utils/image-file.utils';
import { SaveDialogComponent, SaveDialogData } from './save-dialog/save-dialog.component';

type SaveState = 'idle' | 'saving' | 'done' | 'error';

const STATUS_RESET_MS = 3000;

/** Ansicht zum temporären Einlesen eines Bildordners mit optionaler
 *  dauerhafter Übernahme in die Datenbank. */
@Component({
  selector: 'app-import',
  imports: [MatIconModule],
  templateUrl: './import.component.html',
  styleUrl: './import.component.scss',
})
export class ImportComponent implements OnInit, AfterViewInit, OnDestroy {
  saveState: SaveState = 'idle';
  saveMessage = '';

  private readonly imageViewService = inject(ImageViewService);
  private readonly databaseService = inject(DatabaseService);
  private readonly router = inject(Router);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = inject(MatDialog);

  private sub!: Subscription;

  ngOnInit(): void {
    // Bilder aus der DB-Ansicht (Galerie) gehören nicht hierher – nur lokal eingelesene behalten
    if (this.imageViewService.source !== 'local') {
      this.imageViewService.images = [];
      this.imageViewService.folderName = '';
      this.imageViewService.source = '';
    }
    this.sub = this.imageViewService.openFilePicker$.subscribe(() => {
      this.imageViewService.pickAndLoadFolder();
    });
  }

  ngAfterViewInit(): void {
    // Nach Rückkehr aus dem Vollbild zur zuletzt betrachteten Kachel scrollen
    const idx = this.imageViewService.scrollToIndex;
    if (idx > 0) {
      setTimeout(() => {
        const tiles = this.el.nativeElement.querySelectorAll<HTMLElement>('.image-tile');
        tiles[idx]?.scrollIntoView({ behavior: 'instant', block: 'center' });
        this.imageViewService.scrollToIndex = -1;
      });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get imageSrcs(): string[] {
    return this.imageViewService.images.map((i) => i.src);
  }

  openFullscreen(src: string): void {
    this.imageViewService.selectBySrc(src);
    this.router.navigate(['/fullscreen']);
  }

  /** Alle temporär geladenen Bilder komprimiert als WebP dauerhaft in die Datenbank speichern.
   *  Vorher werden Künstler + Titel als Ordner-Schlüssel abgefragt. */
  async saveAllToDb(): Promise<void> {
    if (this.saveState === 'saving') return;

    const { images, folderName } = this.imageViewService;

    const dialogRef = this.dialog.open<SaveDialogComponent, SaveDialogData, SaveDialogData>(
      SaveDialogComponent,
      { data: { artist: '', title: folderName } },
    );
    const result = await firstValueFrom(dialogRef.afterClosed());
    if (!result) return; // abgebrochen

    this.saveState = 'saving';

    try {
      let newCount = 0;
      let dupCount = 0;
      for (let i = 0; i < images.length; i++) {
        const fileName = buildFileName(images[i].name, i, folderName);
        const { base64, width, height, fileSize } = await compressImage(images[i].src);
        const saved = await this.databaseService.saveImage(
          result.artist,
          result.title,
          fileName,
          width,
          height,
          fileSize,
          base64,
        );
        saved.isDuplicate ? dupCount++ : newCount++;
      }
      this.saveState = 'done';
      const parts: string[] = [];
      if (newCount > 0) parts.push(`${newCount} neu gespeichert`);
      if (dupCount > 0) parts.push(`${dupCount} bereits vorhanden`);
      this.saveMessage = parts.join(', ');
    } catch (err) {
      this.saveState = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      this.saveMessage = `Fehler: ${msg.slice(0, 80)}`;
      console.error('saveAllToDb:', err);
    } finally {
      setTimeout(() => {
        this.saveState = 'idle';
        this.saveMessage = '';
      }, STATUS_RESET_MS);
    }
  }
}
