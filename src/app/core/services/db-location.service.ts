import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import {
  DbLocationDialogComponent,
  DbLocationDialogData,
} from '../../shared/db-location-dialog/db-location-dialog.component';
import { DatabaseService, DbLocation } from './database.service';

/** Speicherort der Datenbank wählen: beim ersten Start (leere Datenbank, noch nichts gewählt)
 *  oder wenn der gewählte Ordner nicht erreichbar ist, und auf Wunsch über die Info-Seite */
@Injectable({ providedIn: 'root' })
export class DbLocationService {
  private readonly databaseService = inject(DatabaseService);
  private readonly dialog = inject(MatDialog);

  /** Beim Start: bei Bedarf nachfragen, ohne Wahl geht es nicht weiter */
  async checkAtStart(): Promise<void> {
    const location = await this.databaseService.getDbLocation();
    if (location.unavailable !== null || (!location.chosen && location.isEmpty)) {
      await this.choose(location, true);
    }
  }

  /** Dialog öffnen; liefert den neuen Speicherort, `undefined` bei Abbruch */
  async choose(location: DbLocation, required = false): Promise<DbLocation | undefined> {
    const dialogRef = this.dialog.open<DbLocationDialogComponent, DbLocationDialogData, DbLocation>(
      DbLocationDialogComponent,
      { data: { location, required }, disableClose: required },
    );
    const result = await firstValueFrom(dialogRef.afterClosed());
    // Statt der leeren eine vorhandene Datenbank übernommen: offene Ansichten zeigen noch den
    // leeren Stand, neu laden ist am einfachsten (danach fragt der Start nicht erneut).
    // Beim Verschieben bleibt der Inhalt gleich, dann ist nichts zu tun.
    if (result && location.isEmpty && !result.isEmpty) {
      window.location.reload();
    }
    return result;
  }
}
