import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  NgZone,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ChapterInfo, DatabaseService, ImageRecord } from '../../../core/services/database.service';
import { MangaTab, TabService } from '../../../core/services/tab.service';
import { loadNumber, loadSetting, saveSetting } from '../../../core/utils/settings.utils';
import { horizontalArrow, isTyping, listenKeydownCapture } from '../../../core/utils/keyboard.utils';
import { LoadingHintComponent } from '../../../shared/loading-hint/loading-hint.component';

/** Seitenweise von links nach rechts, von rechts nach links (japanisch) oder endlos scrollen (Webtoon) */
export type ReadingMode = 'ltr' | 'rtl' | 'scroll';
/** Seitenmodus: ganze Seite in Fensterhöhe oder Fensterbreite nutzen (dann scrollen) */
export type PageFit = 'height' | 'width';

/** Zuletzt gewählte Einstellungen gelten als neuer Standard für alle Werke */
const MODE_KEY = 'mangaReadingMode';
const FIT_KEY = 'mangaPageFit';
const ZOOM_KEY = 'mangaZoom';
/** Zoom per Strg + Mausrad oder Knöpfe; 1 = Seite passt (Höhe/Breite) bzw. normale Streifenbreite */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;
const ZOOM_DEFAULT = 1;
/** So viele folgende Seiten werden vorab geladen */
const PRELOAD_PAGES = 2;
/** Beim Scrollen den Lesestand erst speichern, wenn die Seite kurz stehen bleibt */
const SCROLL_SAVE_DELAY_MS = 400;

/** Leseansicht eines Manga-Kapitels im Manga-Tab. Blättern per Klick auf die Seitenhälften oder
 *  Pfeiltasten; am Kapitelende geht es ins nächste Kapitel. Der Lesestand wird bei jeder Seite
 *  gespeichert, Leserichtung und Seitengröße bleiben als Standard bis zur nächsten Änderung. */
@Component({
  selector: 'app-manga-reader',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    LoadingHintComponent,
  ],
  templateUrl: './manga-reader.component.html',
  styleUrl: './manga-reader.component.scss',
})
export class MangaReaderComponent implements OnInit, OnDestroy {
  /** Werk, Kapitel und Seite; der Tab merkt sich den Stand auch beim Wechsel zu anderen Tabs */
  @Input({ required: true }) tab!: MangaTab;
  /** Alle Kapitel des Werks in Lesereihenfolge */
  @Input({ required: true }) chapters: ChapterInfo[] = [];
  /** Zurück zur Kapitelübersicht */
  @Output() readonly closed = new EventEmitter<void>();

  @ViewChild('scrollArea') private scrollArea?: ElementRef<HTMLElement>;
  @ViewChild(MatMenuTrigger) private menuTrigger!: MatMenuTrigger;

  /** Seite und Mausposition des offenen Kontextmenüs */
  menuPage = 0;
  menuX = 0;
  menuY = 0;

  mode: ReadingMode = loadSetting(MODE_KEY, ['ltr', 'rtl', 'scroll'], 'ltr');
  fit: PageFit = loadSetting(FIT_KEY, ['height', 'width'], 'height');
  /** Zuletzt gewählte Zoomstufe (gilt für alle Werke) */
  zoom = loadNumber(ZOOM_KEY, ZOOM_MIN, ZOOM_MAX, ZOOM_DEFAULT);
  readonly zoomMin = ZOOM_MIN;
  readonly zoomMax = ZOOM_MAX;
  readonly zoomDefault = ZOOM_DEFAULT;
  pages: ImageRecord[] = [];
  loading = false;
  /** Letzte Seite des letzten Kapitels überschritten */
  atEnd = false;
  /** Zuletzt fertig geladene Seite (Seitenmodus); weicht sie ab, lädt die aktuelle noch */
  loadedSrc: string | null = null;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly zone = inject(NgZone);
  private observer?: IntersectionObserver;
  private saveTimer?: ReturnType<typeof setTimeout>;
  /** Wechselt bei jedem Kapitelwechsel, damit ältere Antworten verworfen werden */
  private loadId = 0;
  /** In dieser Sitzung zu Ende gelesene Kapitel (die Kapitelliste ist evtl. noch nicht neu geladen) */
  private readonly finishedIds = new Set<number>();
  /** Meldet die Tastatursteuerung wieder ab */
  private readonly stopKeys = listenKeydownCapture((event) => this.onKeydown(event));

  /** Für ein Kapitel geöffnete Tabs schließen sich, sonst geht es zur Kapitelübersicht */
  get backLabel(): string {
    return this.tab.openedForChapter ? 'Tab schließen' : 'Zur Kapitelübersicht';
  }

  get chapterIndex(): number {
    return this.chapters.findIndex((c) => c.id === this.tab.chapterId);
  }

  get hasPrevChapter(): boolean {
    return this.chapterIndex > 0;
  }

  get hasNextChapter(): boolean {
    const i = this.chapterIndex;
    return i >= 0 && i < this.chapters.length - 1;
  }

  get currentSrc(): string | null {
    const page = this.pages[this.tab.page];
    return page ? this.url(page) : null;
  }

  get imageLoading(): boolean {
    return this.mode !== 'scroll' && this.currentSrc !== null && this.currentSrc !== this.loadedSrc;
  }

  ngOnInit(): void {
    const start = this.tab.chapterId ?? this.chapters[0]?.id;
    if (start !== undefined) void this.openChapter(start, this.tab.page);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    clearTimeout(this.saveTimer);
    this.stopKeys();
  }

  url(page: ImageRecord): string {
    return this.databaseService.imageUrl(page.contentHash);
  }

  /** Seitenverhältnis als Platzhalter, damit die Endlos-Ansicht beim Laden nicht springt */
  ratio(page: ImageRecord): string | null {
    return page.width && page.height ? `${page.width} / ${page.height}` : null;
  }

  /** Kapitel öffnen, bei Seite `page` (-1 = letzte Seite, beim Zurückblättern) */
  async openChapter(id: number, page: number): Promise<void> {
    const loadId = ++this.loadId;
    const chapter = this.chapters.find((c) => c.id === id);
    this.tab.chapterId = id;
    this.tab.chapterName = chapter?.name ?? '';
    this.loading = true;
    this.atEnd = false;
    this.observer?.disconnect();

    const pages = await this.databaseService.getChapterImages(id);
    if (loadId !== this.loadId) return;
    this.pages = pages;
    this.tab.pageCount = pages.length;
    this.loading = false;
    const start = page < 0 ? pages.length - 1 : Math.min(page, pages.length - 1);
    this.showPage(Math.max(0, start));

    this.cdr.detectChanges();
    if (this.mode === 'scroll') {
      this.scrollToPage(this.tab.page);
      this.observePages();
    } else {
      this.scrollToTop();
    }
  }

  next(): void {
    if (this.loading || this.atEnd) return;
    if (this.tab.page < this.pages.length - 1) {
      this.showPage(this.tab.page + 1);
      this.scrollToTop();
    } else if (this.hasNextChapter) {
      void this.openChapter(this.chapters[this.chapterIndex + 1].id, 0);
    } else {
      this.atEnd = true;
    }
  }

  prev(): void {
    if (this.loading) return;
    if (this.atEnd) {
      this.atEnd = false;
    } else if (this.tab.page > 0) {
      this.showPage(this.tab.page - 1);
      this.scrollToTop();
    } else if (this.hasPrevChapter) {
      void this.openChapter(this.chapters[this.chapterIndex - 1].id, -1);
    }
  }

  prevChapter(): void {
    if (this.hasPrevChapter) void this.openChapter(this.chapters[this.chapterIndex - 1].id, 0);
  }

  nextChapter(): void {
    if (this.hasNextChapter) void this.openChapter(this.chapters[this.chapterIndex + 1].id, 0);
  }

  /** Klick auf die Seite: in Leserichtung vorne weiter, hinten zurück */
  onPageClick(event: MouseEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const rightHalf = event.clientX - rect.left > rect.width / 2;
    if (rightHalf === (this.mode === 'ltr')) this.next();
    else this.prev();
  }

  setMode(mode: ReadingMode): void {
    this.mode = mode;
    saveSetting(MODE_KEY, mode);
    this.observer?.disconnect();
    this.cdr.detectChanges();
    if (mode === 'scroll') {
      this.scrollToPage(this.tab.page);
      this.observePages();
    } else {
      this.scrollToTop();
    }
  }

  setFit(fit: PageFit): void {
    this.fit = fit;
    saveSetting(FIT_KEY, fit);
  }

  zoomIn(): void {
    this.setZoom(this.zoom + ZOOM_STEP);
  }

  zoomOut(): void {
    this.setZoom(this.zoom - ZOOM_STEP);
  }

  resetZoom(): void {
    this.setZoom(ZOOM_DEFAULT);
  }

  /** Strg + Mausrad wie in der Galerie-Vollbildansicht: nach vorne rein-, nach hinten rauszoomen */
  onWheel(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    if (event.deltaY < 0) this.zoomIn();
    else this.zoomOut();
  }

  /** Zoomstufe setzen und als neuen Standard merken; beim Endlos-Scrollen an der Seite bleiben */
  private setZoom(level: number): void {
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, level));
    if (zoom === this.zoom) return;
    this.zoom = zoom;
    saveSetting(ZOOM_KEY, zoom);
    if (this.mode === 'scroll') {
      this.cdr.detectChanges();
      this.scrollToPage(this.tab.page);
    }
  }

  /** Rechtsklick auf eine Seite: Kontextmenü an der Mausposition */
  openPageMenu(event: MouseEvent, index: number): void {
    event.preventDefault();
    this.menuPage = index;
    this.menuX = event.clientX;
    this.menuY = event.clientY;
    this.cdr.detectChanges(); // Anker erst verschieben, dann öffnen
    this.menuTrigger.openMenu();
  }

  /** Rechtsklick neben das offene Menü schließt es nur, statt das native Menü zu öffnen */
  @HostListener('document:contextmenu', ['$event'])
  onDocumentContextMenu(event: MouseEvent): void {
    if (event.defaultPrevented || !this.menuTrigger?.menuOpen) return;
    event.preventDefault();
    this.menuTrigger.closeMenu();
  }

  /** Nur diese Seite als einzelnes Bild in einem neuen Tab öffnen (im Hintergrund, wie in der Galerie) */
  openPageInTab(): void {
    const page = this.pages[this.menuPage];
    if (page) this.tabService.open(this.tab.folder, [page], 0);
  }

  /** Pfeiltasten blättern in Leserichtung (beim Endlos-Scrollen springt → zur nächsten, ← zur
   *  vorigen Seite), Leertaste/Bild ab weiter, Esc zurück zur Übersicht. Nur im sichtbaren Tab und
   *  nicht beim Tippen oder in offenen Auswahllisten. Läuft vor den Bedienelementen der Leiste,
   *  damit z. B. ein zuletzt angeklickter Umschalter die Pfeiltasten nicht für sich nutzt. */
  private onKeydown(event: KeyboardEvent): void {
    if (!this.isVisible() || isTyping(event)) return;
    if (event.key === 'Escape') {
      this.closed.emit();
      return;
    }
    const arrow = horizontalArrow(event);
    if (this.mode === 'scroll') {
      if (arrow === 0) return; // Hoch/Runter, Leertaste usw. scrollt der Browser
      this.scrollStep(arrow);
    } else {
      // Rechts → links: Pfeil links blättert weiter
      const forward = arrow === (this.mode === 'ltr' ? 1 : -1);
      if (arrow !== 0) forward ? this.next() : this.prev();
      else if (event.key === ' ' || event.key === 'PageDown') this.next();
      else if (event.key === 'PageUp') this.prev();
      else return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  /** Endlos-Ansicht: eine Seite weiter oder zurück springen, über Kapitelgrenzen hinweg */
  private scrollStep(delta: 1 | -1): void {
    if (this.loading) return;
    const target = this.tab.page + delta;
    if (target >= 0 && target < this.pages.length) {
      this.showPage(target);
      this.scrollToPage(target);
    } else if (delta > 0) {
      this.nextChapter();
    } else if (this.hasPrevChapter) {
      void this.openChapter(this.chapters[this.chapterIndex - 1].id, -1);
    }
  }

  /** Seite zeigen, Lesestand speichern und die nächsten Seiten vorladen */
  private showPage(page: number): void {
    this.tab.page = page;
    this.saveProgress();
    this.preload();
  }

  private saveProgress(): void {
    const id = this.tab.chapterId;
    if (id === null || this.pages.length === 0) return;
    if (this.tab.page >= this.pages.length - 1) this.finishedIds.add(id);
    const finished = this.finishedIds.has(id) || !!this.chapters.find((c) => c.id === id)?.finished;
    this.databaseService.setChapterProgress(id, this.tab.page, finished).catch((err) => {
      console.error('setChapterProgress:', err);
    });
  }

  private preload(): void {
    for (let i = this.tab.page + 1; i <= this.tab.page + PRELOAD_PAGES && i < this.pages.length; i++) {
      new Image().src = this.url(this.pages[i]);
    }
    // Am Kapitelende schon die erste Seite des nächsten Kapitels
    const next = this.chapters[this.chapterIndex + 1];
    if (this.tab.page >= this.pages.length - PRELOAD_PAGES && next?.coverHash) {
      new Image().src = this.databaseService.imageUrl(next.coverHash);
    }
  }

  private scrollToTop(): void {
    const area = this.scrollArea?.nativeElement;
    if (area) area.scrollTop = 0;
  }

  private scrollToPage(index: number): void {
    const target = this.scrollArea?.nativeElement.querySelector<HTMLElement>(`[data-index="${index}"]`);
    target?.scrollIntoView({ block: 'start' });
  }

  /** Endlos-Ansicht: die Seite, die die Mitte des Fensters kreuzt, gilt als aktuelle */
  private observePages(): void {
    const area = this.scrollArea?.nativeElement;
    if (!area) return;
    this.observer?.disconnect();
    this.observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (!visible) return;
        const index = Number((visible.target as HTMLElement).dataset['index']);
        this.zone.run(() => {
          if (index === this.tab.page) return;
          this.tab.page = index;
          clearTimeout(this.saveTimer);
          this.saveTimer = setTimeout(() => this.saveProgress(), SCROLL_SAVE_DELAY_MS);
        });
      },
      { root: area, rootMargin: '-50% 0px -50% 0px' },
    );
    area.querySelectorAll('[data-index]').forEach((page) => this.observer!.observe(page));
  }

  /** Ausgeblendete Tabs (display: none) haben kein offsetParent */
  private isVisible(): boolean {
    return this.el.nativeElement.offsetParent !== null;
  }
}
