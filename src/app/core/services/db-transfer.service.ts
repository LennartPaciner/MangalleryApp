import { Injectable, NgZone, inject } from '@angular/core';
import { formatSize } from '../utils/format.utils';
import { DatabaseService, DbLocation, TransferProgress } from './database.service';
import { GalleryStateService } from './gallery-state.service';
import { ImageViewService } from './image-view.service';
import { TabService } from './tab.service';

/** Export und Import der gesamten Datenbank (Umzug auf ein anderes Gerät) sowie ihr Umzug in einen
 *  anderen Ordner. Der Zustand liegt hier statt in der Info-Seite: bei großen Datenbanken dauert
 *  das Minuten, die App bleibt währenddessen benutzbar, und beim Zurückkehren zur Info-Seite ist
 *  der Fortschritt noch da. */
@Injectable({ providedIn: 'root' })
export class DbTransferService {
  /** Laufender Vorgang */
  kind: 'export' | 'import' | 'move' | null = null;
  progress: TransferProgress | null = null;
  /** Ergebnis des letzten Vorgangs */
  message = '';

  private readonly databaseService = inject(DatabaseService);
  private readonly galleryState = inject(GalleryStateService);
  private readonly imageViewService = inject(ImageViewService);
  private readonly tabService = inject(TabService);
  private readonly zone = inject(NgZone);

  get running(): boolean {
    return this.kind !== null;
  }

  /** Beschriftung des Fortschrittsbalkens; vor dem ersten Event nach der gestarteten Aktion */
  get label(): string {
    switch (this.progress?.phase ?? (this.kind === 'import' ? 'copy' : 'export')) {
      case 'export':
        return this.kind === 'move' ? 'Datenbank wird kopiert…' : 'Datenbank wird exportiert…';
      case 'copy':
        return 'Datei wird eingelesen…';
      case 'check':
        return this.kind === 'move' ? 'Kopie wird geprüft…' : 'Datei wird geprüft und übernommen…';
    }
  }

  /** Fortschritt in Prozent; null, solange die Dauer unbekannt ist (Balken läuft dann endlos) */
  get percent(): number | null {
    const p = this.progress;
    return p && p.total > 0 ? (p.done / p.total) * 100 : null;
  }

  /** z. B. „1,2 GB / 3,4 GB · 35 %“; leer, solange die Dauer unbekannt ist */
  get count(): string {
    const p = this.progress;
    const percent = this.percent;
    if (!p || percent === null) return '';
    return `${formatSize(p.done)} / ${formatSize(p.total)} · ${Math.floor(percent)} %`;
  }

  /** Gesamten Inhalt nach `path` schreiben */
  async exportTo(path: string): Promise<void> {
    this.start('export');
    try {
      const size = await this.databaseService.exportDatabase(path, this.onProgress);
      this.message = `Exportiert nach ${path} (${formatSize(size)}).`;
    } catch (err) {
      this.fail('exportDatabase', err);
    } finally {
      this.kind = null;
    }
  }

  /** Datenbank durch die Datei an `path` ersetzen */
  async importFrom(path: string): Promise<void> {
    this.start('import');
    try {
      await this.databaseService.importDatabase(path, this.onProgress);
      this.resetViews();
      this.message = 'Die Datenbank wurde importiert.';
    } catch (err) {
      this.fail('importDatabase', err);
    } finally {
      this.kind = null;
    }
  }

  /** Datenbank samt Inhalt in den Ordner `dir` verschieben (null = Standardordner). Fehler gehen an
   *  den Aufrufer (Dialog), damit man gleich einen anderen Ordner wählen kann. */
  async moveTo(dir: string | null): Promise<DbLocation> {
    this.start('move');
    try {
      return await this.databaseService.moveDatabase(dir, this.onProgress);
    } finally {
      this.kind = null;
    }
  }

  /** Nach dem Leeren oder Ersetzen der Datenbank: offene Ansichten zeigen sonst noch alte Ordner */
  resetViews(): void {
    this.galleryState.records = [];
    this.galleryState.folder = null;
    if (this.imageViewService.source === 'db') this.imageViewService.clear();
    this.tabService.closeAll();
  }

  private start(kind: 'export' | 'import' | 'move'): void {
    this.kind = kind;
    this.progress = null;
    this.message = '';
  }

  private fail(command: string, err: unknown): void {
    this.message = `Fehler: ${err instanceof Error ? err.message : String(err)}`;
    console.error(`${command}:`, err);
  }

  /** Tauri-Events kommen außerhalb der Angular-Zone an */
  private readonly onProgress = (p: TransferProgress): void => {
    this.zone.run(() => (this.progress = p));
  };
}
