import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { DatabaseService, FolderSummary } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { FolderTileComponent } from '../../shared/folder-tile/folder-tile.component';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { MiddleClickDirective } from '../../shared/middle-click.directive';
import { TileSizeToggleComponent } from '../../shared/tile-size-toggle/tile-size-toggle.component';

/** Ordner werden in Schritten dieser Größe nachgeladen, sobald man ans Ende scrollt */
const PAGE_SIZE = 50;

/** Ergebnisse der Tag-Suche (/search?tag=…&tag=…): alle Ordner, die jeden gesuchten Tag haben
 *  (weitere Tags sind erlaubt), höchste Summe der Gewichte dieser Tags zuerst.
 *  Ein Klick öffnet den Ordner in einem neuen Tab, erst dort werden seine Bilder geladen. */
@Component({
  selector: 'app-search',
  imports: [MatIconModule, FolderTileComponent, LoadingHintComponent, MiddleClickDirective, TileSizeToggleComponent],
  templateUrl: './search.component.html',
  styleUrl: './search.component.scss',
})
export class SearchComponent implements AfterViewInit, OnDestroy {
  @ViewChild('sentinel') private sentinel!: ElementRef<HTMLElement>;

  tags: string[] = [];
  folders: FolderSummary[] = [];
  total = 0;
  loading = false;
  /** Erste Seite geladen (vorher Ladeanzeige statt Leer-Hinweis) */
  loaded = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  private readonly zone = inject(NgZone);
  private observer?: IntersectionObserver;
  /** Wechselt bei neuer Suche, damit ältere Antworten verworfen werden */
  private generation = 0;

  constructor() {
    // Neue Suche aus der Leiste: gleiche Komponente, andere Tags
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        this.tags = params.getAll('tag');
        this.reset();
      });
    // Gewichte oder Tags wurden anderswo geändert: Liste an Ort und Stelle neu laden
    this.databaseService.tagsChanged$.pipe(takeUntilDestroyed()).subscribe(() => this.refresh());
  }

  get hasMore(): boolean {
    return this.folders.length < this.total;
  }

  /** Lädt nach, sobald das Listenende in Sicht kommt */
  ngAfterViewInit(): void {
    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) this.zone.run(() => this.loadMore());
    });
    this.observer.observe(this.sentinel.nativeElement);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  /** Liste verwerfen und ab der ersten Seite neu laden */
  private reset(): void {
    this.generation++;
    this.folders = [];
    this.total = 0;
    this.loaded = false;
    this.loading = false;
    this.loadMore();
  }

  /** Bereits geladene Ordner neu laden; die Scrollposition bleibt erhalten */
  private async refresh(): Promise<void> {
    if (this.tags.length === 0 || !this.loaded) return;
    const generation = ++this.generation;
    this.loading = true;
    try {
      const page = await this.databaseService.searchFolders(
        this.tags,
        0,
        Math.max(PAGE_SIZE, this.folders.length),
      );
      if (generation !== this.generation) return;
      this.folders = page.folders;
      this.total = page.total;
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  async loadMore(): Promise<void> {
    if (this.tags.length === 0 || this.loading || (this.loaded && !this.hasMore)) return;
    const generation = this.generation;
    this.loading = true;
    try {
      const page = await this.databaseService.searchFolders(this.tags, this.folders.length, PAGE_SIZE);
      if (generation !== this.generation) return;
      this.folders = [...this.folders, ...page.folders];
      this.total = page.total;
      this.loaded = true;
    } finally {
      if (generation === this.generation) this.loading = false;
    }
    // Ist das Ende danach noch sichtbar (großes Fenster), erneut prüfen lassen
    const sentinel = this.sentinel?.nativeElement;
    if (sentinel && this.hasMore) {
      this.observer?.unobserve(sentinel);
      this.observer?.observe(sentinel);
    }
  }

  /** Linksklick: im neuen Tab öffnen und dorthin wechseln */
  open(folder: FolderSummary): void {
    this.tabService.openFolder(folder);
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openInBackground(folder: FolderSummary): void {
    this.tabService.openFolder(folder, false);
  }

  /** Gesuchten Tag als eigene Tag-Galerie in einem neuen Tab öffnen */
  openTag(tag: string): void {
    this.tabService.openTag(tag);
  }
}
