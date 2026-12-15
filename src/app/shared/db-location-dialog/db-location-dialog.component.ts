import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { open } from '@tauri-apps/plugin-dialog';
import { DatabaseService, DbLocation } from '../../core/services/database.service';
import { DbTransferService } from '../../core/services/db-transfer.service';
import { formatSize } from '../../core/utils/format.utils';
import { TransferProgressComponent } from '../transfer-progress/transfer-progress.component';

export interface DbLocationDialogData {
  location: DbLocation;
  /** Beim Start: ohne Wahl geht es nicht weiter, daher kein Abbrechen */
  required: boolean;
}

/** Ordner für die Datenbank wählen. Leer (erster Start, gewählter Ordner nicht erreichbar):
 *  dort anlegen oder eine vorhandene übernehmen. Mit Inhalt (Info-Seite): samt Inhalt dorthin
 *  verschieben. Schließt mit dem neuen Speicherort. */
@Component({
  selector: 'app-db-location-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatProgressBarModule, TransferProgressComponent],
  templateUrl: './db-location-dialog.component.html',
  styleUrl: './db-location-dialog.component.scss',
})
export class DbLocationDialogComponent {
  readonly data = inject<DbLocationDialogData>(MAT_DIALOG_DATA);
  readonly location = this.data.location;
  /** Mit Inhalt wird verschoben statt nur gewählt */
  readonly moving = !this.location.isEmpty;
  readonly formatSize = formatSize;
  readonly transfer = inject(DbTransferService);

  /** Ordner der laufenden Datenbank; null = Standardordner */
  readonly currentDir = this.location.dir === this.location.defaultDir ? null : this.location.dir;
  /** Ausgewählter Ordner; null = Standardordner */
  dir: string | null = this.location.unavailable ?? this.currentDir;
  saving = false;
  error = '';

  private readonly databaseService = inject(DatabaseService);
  private readonly dialogRef = inject<MatDialogRef<DbLocationDialogComponent, DbLocation>>(MatDialogRef);

  get shownDir(): string {
    return this.dir ?? this.location.defaultDir;
  }

  /** Verschieben an den bisherigen Ort ergibt keinen Sinn */
  get canConfirm(): boolean {
    return !this.saving && !(this.moving && this.dir === this.currentDir);
  }

  get confirmLabel(): string {
    if (this.moving) return 'Verschieben';
    return this.location.unavailable !== null && this.dir === this.location.unavailable
      ? 'Erneut versuchen'
      : 'Übernehmen';
  }

  async pick(): Promise<void> {
    const dir = await open({
      title: 'Ordner für die Datenbank wählen',
      directory: true,
      multiple: false,
      defaultPath: this.shownDir,
    });
    if (dir) {
      this.dir = dir;
      this.error = '';
    }
  }

  useDefault(): void {
    this.dir = null;
    this.error = '';
  }

  /** Fehler (Ordner ungeeignet, zu wenig Platz, …) bleiben im Dialog stehen. Während des
   *  Verschiebens lässt sich der Dialog nicht schließen. */
  async confirm(): Promise<void> {
    this.saving = true;
    this.error = '';
    this.dialogRef.disableClose = true;
    try {
      const location = this.moving
        ? await this.transfer.moveTo(this.dir)
        : await this.databaseService.setDbLocation(this.dir);
      this.dialogRef.close(location);
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      console.error(this.moving ? 'moveDatabase:' : 'setDbLocation:', err);
    } finally {
      this.saving = false;
      this.dialogRef.disableClose = this.data.required;
    }
  }
}
