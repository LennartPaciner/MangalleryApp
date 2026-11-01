import { Component, Input, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { DatabaseService, FolderSummary } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { FolderTileComponent } from '../../shared/folder-tile/folder-tile.component';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { MiddleClickDirective } from '../../shared/middle-click.directive';

/** Künstler-Galerie (Künstler-Tab): alle Ordner eines Künstlers als Titelbilder, unabhängig von
 *  ihren Tags. Höchstes Gewicht (stärkster Tag des Ordners) zuerst, Ordner ohne Tags am Ende.
 *  Ein Klick öffnet den Ordner in einem neuen Tab, erst dort werden seine Bilder geladen. */
@Component({
  selector: 'app-artist-gallery',
  imports: [MatIconModule, FolderTileComponent, LoadingHintComponent, MiddleClickDirective],
  templateUrl: './artist-gallery.component.html',
  styleUrl: './artist-gallery.component.scss',
})
export class ArtistGalleryComponent {
  artist = '';
  folders: FolderSummary[] = [];
  /** Erste Liste geladen (vorher Ladeanzeige statt Leer-Hinweis) */
  loaded = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  /** Wechselt bei jedem Laden, damit ältere Antworten verworfen werden */
  private generation = 0;

  @Input({ required: true }) set artistName(name: string) {
    if (name === this.artist) return;
    this.artist = name;
    this.loaded = false;
    this.folders = [];
    this.load();
  }

  constructor() {
    // Gewichte, Tags oder Ordner wurden anderswo geändert: Liste an Ort und Stelle neu laden
    this.databaseService.tagsChanged$.pipe(takeUntilDestroyed()).subscribe(() => this.load());
  }

  async load(): Promise<void> {
    if (!this.artist) return;
    const generation = ++this.generation;
    const folders = await this.databaseService.getArtistFolders(this.artist);
    if (generation !== this.generation) return;
    this.folders = folders;
    this.loaded = true;
  }

  /** Linksklick: im neuen Tab öffnen und dorthin wechseln */
  open(folder: FolderSummary): void {
    this.tabService.openFolder(folder);
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openInBackground(folder: FolderSummary): void {
    this.tabService.openFolder(folder, false);
  }
}
