import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import { getName, getVersion } from '@tauri-apps/api/app';
import { open, save } from '@tauri-apps/plugin-dialog';
import { DatabaseService, DbInfo, DbLocation } from '../../core/services/database.service';
import { DbLocationService } from '../../core/services/db-location.service';
import { SaveJobService } from '../../core/services/save-job.service';
import { DbTransferService } from '../../core/services/db-transfer.service';
import { formatSize } from '../../core/utils/format.utils';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/confirm-dialog/confirm-dialog.component';
import { TransferProgressComponent } from '../../shared/transfer-progress/transfer-progress.component';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';

/** Regler-Position, ab der das Leeren der Datenbank entsperrt ist */
const UNLOCK_VALUE = 100;

/** Dateifilter für Export und Import */
const DB_FILTERS = [{ name: 'Galerie-Datenbank', extensions: ['db'] }];

/** Informationen über Anwendung und Datenbank, inkl. Wechsel des Speicherorts, Export/Import für
 *  den Umzug auf ein anderes Gerät und Leeren der gesamten Datenbank */
@Component({
  selector: 'app-info',
  imports: [FormsModule, MatButtonModule, MatIconModule, MatSliderModule, TransferProgressComponent, LoadingHintComponent],
  templateUrl: './info.component.html',
  styleUrl: './info.component.scss',
})
export class InfoComponent implements OnInit {
  info: DbInfo | null = null;
  location: DbLocation | null = null;
  /** Ergebnis des letzten Wechsels des Speicherorts */
  locationMessage = '';
  appName = '';
  appVersion = '';
  slide = 0;
  clearing = false;
  /** Wechsel zu einer anderen Datenbank läuft */
  switching = false;
  message = '';

  /** Export und Import laufen im Service weiter, auch wenn die Seite verlassen wird */
  readonly transfer = inject(DbTransferService);
  /** Während Bilder gespeichert werden, darf die Datenbank nicht umziehen */
  readonly saveJob = inject(SaveJobService);
  readonly formatSize = formatSize;

  private readonly databaseService = inject(DatabaseService);
  private readonly dbLocation = inject(DbLocationService);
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

  /** Export, Import, Leeren oder Wechsel läuft – dann keine weitere Aktion starten */
  get busy(): boolean {
    return this.clearing || this.switching || this.transfer.running;
  }

  async ngOnInit(): Promise<void> {
    [this.appName, this.appVersion] = await Promise.all([getName(), getVersion()]);
    await this.loadInfo();
  }

  async loadInfo(): Promise<void> {
    [this.info, this.location] = await Promise.all([
      this.databaseService.getDbInfo(),
      this.databaseService.getDbLocation(),
    ]);
  }

  /** Datenbank in einen anderen Ordner verschieben; leer auch einen bisherigen wieder einbinden */
  async changeLocation(): Promise<void> {
    if (!this.location) return;
    const location = await this.dbLocation.choose(this.location);
    if (!location) return;
    this.locationMessage = `Die Datenbank liegt jetzt in ${location.dir}.`;
    await this.loadInfo();
  }

  /** Andere vorhandene Datenbank (app.db) als aktive wählen; die bisherige bleibt erhalten */
  async switchDatabase(): Promise<void> {
    if (!this.location) return;
    const path = await open({
      title: 'Datenbank wählen (app.db)',
      multiple: false,
      directory: false,
      defaultPath: this.location.dir,
      filters: DB_FILTERS,
    });
    if (!path) return;

    this.switching = true;
    this.locationMessage = '';
    try {
      const location = await this.databaseService.switchDatabase(path);
      this.transfer.resetViews();
      this.locationMessage = `Aktive Datenbank: ${location.path}`;
    } catch (err) {
      this.locationMessage = `Fehler: ${err instanceof Error ? err.message : String(err)}`;
      console.error('switchDatabase:', err);
    } finally {
      this.switching = false;
      await this.loadInfo();
    }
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
      this.transfer.resetViews();
      this.message = 'Die Datenbank wurde geleert.';
    } catch (err) {
      this.message = `Fehler: ${err instanceof Error ? err.message : String(err)}`;
      console.error('clearDatabase:', err);
    } finally {
      this.clearing = false;
      await this.loadInfo();
    }
  }

  /** Gesamten Inhalt in eine Datei schreiben, die auf einem anderen Gerät importiert werden kann */
  async exportDb(): Promise<void> {
    const path = await save({
      title: 'Datenbank exportieren',
      defaultPath: `galerie-${this.today()}.db`,
      filters: DB_FILTERS,
    });
    if (path) await this.transfer.exportTo(path);
  }

  /** Datenbank durch einen Export (z. B. vom alten Gerät) ersetzen; bei vorhandenen Daten mit Rückfrage */
  async importDb(): Promise<void> {
    const path = await open({ title: 'Datenbank importieren', multiple: false, filters: DB_FILTERS });
    if (!path) return;

    if (this.hasData) {
      const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(
        ConfirmDialogComponent,
        {
          data: {
            title: 'Datenbank importieren',
            message: `Die aktuellen ${this.info?.artists.length} Künstler mit ${this.totalTitles} Titeln und ${this.totalImages} Bildern werden vollständig durch den Inhalt der Datei ersetzt.`,
            hint: 'Wer den aktuellen Stand behalten will, exportiert ihn vorher.',
            confirmLabel: 'Ersetzen',
          },
        },
      );
      if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    }

    await this.transfer.importFrom(path);
    await this.loadInfo();
  }

  /** Heutiges Datum als JJJJ-MM-TT für den Dateinamen */
  private today(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
}
