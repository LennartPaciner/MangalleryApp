import { AfterViewInit, Component, ElementRef, Input, NgZone, OnDestroy, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import {
  DatabaseService,
  FolderSummary,
  MAX_TAG_WEIGHT,
  MIN_TAG_WEIGHT,
  TOP_TAG,
  TOP_TAG_LIMIT,
} from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { FolderTileComponent } from '../../shared/folder-tile/folder-tile.component';
import { MiddleClickDirective } from '../../shared/middle-click.directive';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';
import { TileSizeToggleComponent } from '../../shared/tile-size-toggle/tile-size-toggle.component';

/** Ordner werden in Schritten dieser Größe nachgeladen, sobald man ans Ende scrollt */
const PAGE_SIZE = 50;

/** Tag-Galerie: alle Ordner eines Tags als Titelbilder, höchstes Gewicht zuerst, optional ab einem
 *  Mindestgewicht. Für den Top-Tag ist das die Seite „Top Galerien“.
 *  Ein Klick öffnet den Ordner in einem neuen Tab, erst dort werden seine Bilder geladen.
 *  Per Drag & Drop lassen sich Ordner umsortieren; sie übernehmen dabei das Gewicht ihres neuen
 *  Nachbarn, damit die Liste nach Gewicht sortiert bleibt. */
@Component({
  selector: 'app-tag-gallery',
  imports: [
    FormsModule,
    MatIconModule,
    MatSliderModule,
    CdkDropList,
    CdkDrag,
    FolderTileComponent,
    MiddleClickDirective,
    LoadingHintComponent,
    TileSizeToggleComponent,
  ],
  templateUrl: './tag-gallery.component.html',
  styleUrl: './tag-gallery.component.scss',
})
export class TagGalleryComponent implements AfterViewInit, OnDestroy {
  @ViewChild('sentinel') private sentinel!: ElementRef<HTMLElement>;

  readonly minWeightLimit = MIN_TAG_WEIGHT;
  readonly maxWeightLimit = MAX_TAG_WEIGHT;
  readonly topTagLimit = TOP_TAG_LIMIT;

  tag = '';
  minWeight = MIN_TAG_WEIGHT;
  folders: FolderSummary[] = [];
  /** Ordner, die das Mindestgewicht erfüllen */
  total = 0;
  /** Alle Ordner mit diesem Tag */
  tagTotal = 0;
  loading = false;
  /** Erste Seite geladen (vorher keinen Leer-Hinweis zeigen) */
  loaded = false;
  /** Fehler beim Speichern einer Verschiebung */
  moveError = '';

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  private readonly zone = inject(NgZone);
  private observer?: IntersectionObserver;
  /** Wechselt bei neuem Tag oder Filter, damit ältere Antworten verworfen werden */
  private generation = 0;
  /** Nach einem Ziehen löst das Loslassen sonst noch einen Klick (Öffnen) aus */
  private suppressClick = false;

  /** Im Tag-Tab kommt der Tag als Input (auch nach einem Umbenennen), sonst aus der Route */
  @Input() set tagName(name: string) {
    if (name !== this.tag) this.showTag(name);
  }

  constructor() {
    // Als Route: gleiche Komponente für verschiedene Tags, bei jedem Wechsel neu laden
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        const name = params.get('name');
        if (name !== null) this.showTag(name);
      });
    // Tags wurden anderswo geändert (z. B. Gewicht im Dialog „Tags bearbeiten“)
    this.databaseService.tagsChanged$.pipe(takeUntilDestroyed()).subscribe(() => this.refresh());
  }

  get isTop(): boolean {
    return this.tag.toLowerCase() === TOP_TAG;
  }

  get hasMore(): boolean {
    return this.folders.length < this.total;
  }

  get filtered(): boolean {
    return this.minWeight > MIN_TAG_WEIGHT;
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

  private showTag(name: string): void {
    this.tag = name;
    this.minWeight = MIN_TAG_WEIGHT;
    this.reset();
  }

  /** Liste verwerfen und ab der ersten Seite neu laden (neuer Tag oder Mindestgewicht) */
  reset(): void {
    this.generation++;
    this.folders = [];
    this.total = 0;
    this.loaded = false;
    this.loading = false;
    this.loadMore();
  }

  /** Nach Änderungen an Tags: die bereits geladenen Ordner neu laden. Die Liste wird an Ort und
   *  Stelle ersetzt, daher bleibt die Scrollposition erhalten. */
  async refresh(): Promise<void> {
    if (!this.tag || !this.loaded) return;
    const generation = ++this.generation;
    this.loading = true;
    try {
      const page = await this.databaseService.getTaggedFolders(
        this.tag,
        this.minWeight,
        0,
        Math.max(PAGE_SIZE, this.folders.length),
      );
      if (generation !== this.generation) return;
      this.folders = page.folders;
      this.total = page.total;
      this.tagTotal = page.tagTotal;
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  async loadMore(): Promise<void> {
    if (!this.tag || this.loading || (this.loaded && !this.hasMore)) return;
    const generation = this.generation;
    this.loading = true;
    try {
      const page = await this.databaseService.getTaggedFolders(
        this.tag,
        this.minWeight,
        this.folders.length,
        PAGE_SIZE,
      );
      if (generation !== this.generation) return;
      this.folders = [...this.folders, ...page.folders];
      this.total = page.total;
      this.tagTotal = page.tagTotal;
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

  /** Linksklick: im neuen Tab öffnen und dorthin wechseln (nicht direkt nach einem Ziehen) */
  open(folder: FolderSummary): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.tabService.openFolder(folder);
  }

  onDragStarted(): void {
    this.suppressClick = true;
  }

  /** Ordner an neuer Stelle ablegen. Nach links gezogen übernimmt er das Gewicht des neuen rechten
   *  Nachbarn, nach rechts gezogen das des neuen linken – so bleibt die Liste nach Gewicht sortiert.
   *  Die Anzeige wird sofort aktualisiert, bei einem Fehler neu geladen. */
  async onDrop(event: CdkDragDrop<FolderSummary[]>): Promise<void> {
    const from = event.previousIndex;
    const to = event.currentIndex;
    if (from === to) return;

    const folders = [...this.folders];
    const [moved] = folders.splice(from, 1);
    folders.splice(to, 0, moved);
    const left = folders[to - 1];
    const right = folders[to + 1];
    const weight = (to < from ? right?.weight : left?.weight) ?? moved.weight ?? MIN_TAG_WEIGHT;
    // Innerhalb der Gewichtsstufe direkt vor dem rechten Nachbarn, sonst an deren Ende
    const before = right?.weight === weight ? right : null;

    this.folders = folders.map((f) => (f === moved ? { ...f, weight } : f));
    this.moveError = '';
    try {
      await this.databaseService.moveTaggedFolder(this.tag, moved, weight, before);
    } catch (err) {
      this.moveError = `Verschieben fehlgeschlagen: ${err}`;
      this.reset();
    }
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openInBackground(folder: FolderSummary): void {
    this.tabService.openFolder(folder, false);
  }

  /** Neue Interaktion: Klicksperre nach einem Ziehen aufheben */
  onMouseDown(): void {
    this.suppressClick = false;
  }
}
