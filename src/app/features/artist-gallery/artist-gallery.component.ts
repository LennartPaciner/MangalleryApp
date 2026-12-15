import { Component, Input, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { MatIconModule } from '@angular/material/icon';
import { DatabaseService, FolderSummary } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { FolderTileComponent } from '../../shared/folder-tile/folder-tile.component';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { MiddleClickDirective } from '../../shared/middle-click.directive';
import { TileSizeToggleComponent } from '../../shared/tile-size-toggle/tile-size-toggle.component';

/** Künstler-Galerie (Künstler-Tab): alle Ordner eines Künstlers als Titelbilder, unabhängig von
 *  ihren Tags. Per Drag & Drop lässt sich die Reihenfolge festlegen und bleibt gespeichert; noch
 *  nicht einsortierte Ordner folgen nach höchstem Gewicht (stärkster Tag), ohne Tags am Ende.
 *  Ein Klick öffnet den Ordner in einem neuen Tab, erst dort werden seine Bilder geladen. */
@Component({
  selector: 'app-artist-gallery',
  imports: [
    MatIconModule,
    CdkDropList,
    CdkDrag,
    FolderTileComponent,
    LoadingHintComponent,
    MiddleClickDirective,
    TileSizeToggleComponent,
  ],
  templateUrl: './artist-gallery.component.html',
  styleUrl: './artist-gallery.component.scss',
})
export class ArtistGalleryComponent {
  artist = '';
  /** Galerien des Künstlers (per Drag & Drop sortierbar) */
  folders: FolderSummary[] = [];
  /** Manga-Werke des Künstlers, eigener Abschnitt */
  mangas: FolderSummary[] = [];
  /** Erste Liste geladen (vorher Ladeanzeige statt Leer-Hinweis) */
  loaded = false;
  /** Fehler beim Speichern einer Verschiebung */
  moveError = '';
  /** Nach einem Ziehen löst das Loslassen sonst noch einen Klick (Öffnen) aus */
  private suppressClick = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  /** Wechselt bei jedem Laden, damit ältere Antworten verworfen werden */
  private generation = 0;

  @Input({ required: true }) set artistName(name: string) {
    if (name === this.artist) return;
    this.artist = name;
    this.loaded = false;
    this.folders = [];
    this.mangas = [];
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
    this.folders = folders.filter((f) => f.kind === 'gallery');
    this.mangas = folders.filter((f) => f.kind === 'manga');
    this.loaded = true;
  }

  /** Manga-Werk im neuen Tab öffnen (Mittelklick: im Hintergrund) */
  openManga(work: FolderSummary, activate = true): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.tabService.openManga(work, activate);
  }

  /** Linksklick: im neuen Tab öffnen und dorthin wechseln (nicht direkt nach einem Ziehen) */
  open(folder: FolderSummary): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.tabService.openFolder(folder);
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openInBackground(folder: FolderSummary): void {
    this.tabService.openFolder(folder, false);
  }

  onDragStarted(): void {
    this.suppressClick = true;
  }

  /** Neue Interaktion: Klicksperre nach einem Ziehen aufheben */
  onMouseDown(): void {
    this.suppressClick = false;
  }

  /** Ordner an neuer Stelle ablegen und die ganze Reihenfolge speichern. Die Anzeige wird sofort
   *  aktualisiert, bei einem Fehler neu geladen. */
  async onDrop(event: CdkDragDrop<FolderSummary[]>): Promise<void> {
    if (event.previousIndex === event.currentIndex) return;
    const folders = [...this.folders];
    moveItemInArray(folders, event.previousIndex, event.currentIndex);
    this.folders = folders;
    this.moveError = '';
    try {
      await this.databaseService.reorderArtistFolders(
        this.artist,
        folders.map((f) => f.title),
      );
    } catch (err) {
      this.moveError = `Verschieben fehlgeschlagen: ${err}`;
      this.load();
    }
  }
}
