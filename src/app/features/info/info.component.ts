import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import { getName, getVersion } from '@tauri-apps/api/app';
import { DatabaseService, DbInfo } from '../../core/services/database.service';
import { GalleryStateService } from '../../core/services/gallery-state.service';
import { ImageViewService } from '../../core/services/image-view.service';
import { TabService } from '../../core/services/tab.service';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/confirm-dialog/confirm-dialog.component';

/** Regler-Position, ab der das Leeren der Datenbank entsperrt ist */
const UNLOCK_VALUE = 100;

const SIZE_UNITS = ['B', 'kB', 'MB', 'GB'];

/** Informationen über Anwendung und Datenbank, inkl. Leeren der gesamten Datenbank */
@Component({
  selector: 'app-info',
  imports: [FormsModule, MatIconModule, MatSliderModule],
  templateUrl: './info.component.html',
  styleUrl: './info.component.scss',
})
export class InfoComponent implements OnInit {
  info: DbInfo | null = null;
  appName = '';
  appVersion = '';
  slide = 0;
  clearing = false;
  message = '';

  private readonly databaseService = inject(DatabaseService);
  private readonly galleryState = inject(GalleryStateService);
  private readonly imageViewService = inject(ImageViewService);
  private readonly tabService = inject(TabService);
  private readonly dialog = inject(MatDialog);

  get totalTitles(): number {
    return this.info?.artists.reduce((sum, a) => sum + a.titleCount, 0) ?? 0;
  }

  get totalImages(): number {
    return this.info?.artists.reduce((sum, a) => sum + a.imageCount, 0) ?? 0;
  }

  get hasData(): boolean {
    return (this.info?.artists.length ?? 0) > 0;
  }

  async ngOnInit(): Promise<void> {
    [this.appName, this.appVersion] = await Promise.all([getName(), getVersion()]);
    await this.loadInfo();
  }

  async loadInfo(): Promise<void> {
    this.info = await this.databaseService.getDbInfo();
  }

  /** Beim Loslassen: nur ganz rechts geht es weiter zur Rückfrage, der Regler springt immer zurück */
  async onSlideRelease(): Promise<void> {
    const unlocked = this.slide >= UNLOCK_VALUE;
    this.slide = 0;
    if (!unlocked) return;

    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(
      ConfirmDialogComponent,
      {
        data: {
          title: 'Datenbank leeren',
          message: `Alle ${this.info?.artists.length} Künstler mit ${this.totalTitles} Titeln und ${this.totalImages} Bildern werden endgültig gelöscht.`,
          hint: 'Dies kann nicht rückgängig gemacht werden.',
          confirmLabel: 'Alles löschen',
        },
      },
    );
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;

    this.clearing = true;
    this.message = '';
    try {
      await this.databaseService.clearDatabase();
      // Galerie zeigt sonst noch den gelöschten Ordner
      this.galleryState.records = [];
      this.galleryState.folder = null;
      if (this.imageViewService.source === 'db') this.imageViewService.clear();
      this.tabService.closeAll();
      this.message = 'Die Datenbank wurde geleert.';
    } catch (err) {
      this.message = `Fehler: ${err instanceof Error ? err.message : String(err)}`;
      console.error('clearDatabase:', err);
    } finally {
      this.clearing = false;
      await this.loadInfo();
    }
  }

  /** Bytegröße mit metrischen Präfixen (1 kB = 1000 B) */
  formatSize(bytes: number): string {
    let value = bytes;
    let unit = 0;
    while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
      value /= 1000;
      unit++;
    }
    const digits = unit >= 2 ? 1 : 0;
    return `${value.toLocaleString('de-DE', { maximumFractionDigits: digits })} ${SIZE_UNITS[unit]}`;
  }
}
