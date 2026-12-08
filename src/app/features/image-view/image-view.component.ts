import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  Input,
  NgZone,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
} from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Folder, ImageRecord } from '../../core/services/database.service';
import { GalleryStateService } from '../../core/services/gallery-state.service';
import { GalleryImage, ImageSequence, ImageViewService } from '../../core/services/image-view.service';
import { TabService, ViewerTab } from '../../core/services/tab.service';
import { loadNumber, loadSetting, saveSetting } from '../../core/utils/settings.utils';
import { horizontalArrow, isTyping, listenKeydownCapture } from '../../core/utils/keyboard.utils';

const BASE_WIDTH = 1200;
const ZOOM_STEP = 0.25;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
/** Ohne gemerkte Stufe leicht hineingezoomt (erste Stufe); „Zurücksetzen“ kehrt hierher zurück */
const ZOOM_DEFAULT = ZOOM_MIN + ZOOM_STEP;
/** Zuletzt gewählte Zoomstufe und Lesemodus der Galerie-Vollbildansicht */
const ZOOM_KEY = 'galleryZoom';
const MODE_KEY = 'galleryReadingMode';

/** Bild für Bild von links nach rechts, von rechts nach links oder alle untereinander */
export type GalleryMode = 'ltr' | 'rtl' | 'scroll';

const MODES: { value: GalleryMode; icon: string; label: string }[] = [
  { value: 'ltr', icon: 'arrow_forward', label: 'Bild für Bild von links nach rechts' },
  { value: 'rtl', icon: 'arrow_back', label: 'Bild für Bild von rechts nach links' },
  { value: 'scroll', icon: 'swap_vert', label: 'Alle Bilder untereinander (endlos scrollen)' },
];

/** Vollbildansicht mit Bildnavigation, Zoom und Lesemodus.
 *  Als Route zeigt sie die Bilder der Hauptansicht, mit `tab` die eines Bild-Tabs. */
@Component({
  selector: 'app-image-view',
  imports: [MatIconModule, MatMenuModule, MatProgressSpinnerModule],
  templateUrl: './image-view.component.html',
  styleUrl: './image-view.component.scss',
})
export class ImageViewComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('scrollContainer') scrollContainerRef!: ElementRef<HTMLElement>;

  /** Gesetzt, wenn die Ansicht in einem Tab statt als Route angezeigt wird */
  @Input() tab?: ViewerTab;

  readonly defaultZoom = ZOOM_DEFAULT;
  readonly modes = MODES;
  /** Startet mit der zuletzt gewählten Zoomstufe (gilt für alle Vollbildansichten) */
  zoomLevel = loadNumber(ZOOM_KEY, ZOOM_MIN, ZOOM_MAX, ZOOM_DEFAULT);
  /** Zuletzt gewählter Lesemodus, gilt als Standard bis zur nächsten Änderung */
  mode: GalleryMode = loadSetting(MODE_KEY, ['ltr', 'rtl', 'scroll'], 'ltr');

  /** Bild und Mausposition des offenen Kontextmenüs */
  menuIndex = 0;
  menuX = 0;
  menuY = 0;

  @ViewChild(MatMenuTrigger) private menuTrigger!: MatMenuTrigger;

  private readonly imageViewService = inject(ImageViewService);
  private readonly galleryState = inject(GalleryStateService);
  private readonly tabService = inject(TabService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly zone = inject(NgZone);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Meldet die Tastatursteuerung wieder ab */
  private readonly stopKeys = listenKeydownCapture((event) => this.onKeydown(event));
  /** Endlos-Ansicht: welches Bild gerade die Fenstermitte kreuzt */
  private pageObserver?: IntersectionObserver;
  /** Erkennt, wann ein im Hintergrund geöffneter Tab sichtbar wird */
  private sizeObserver?: ResizeObserver;
  /** Endlos-Ansicht steht am aktuellen Bild (erst möglich, wenn die Ansicht sichtbar ist) */
  private positioned = false;

  private get sequence(): ImageSequence {
    return this.tab ?? this.imageViewService;
  }

  ngOnInit(): void {
    if (!this.tab && !this.imageSrc) {
      this.router.navigate(['/']);
    }
  }

  ngAfterViewInit(): void {
    // Ausgeblendete Tabs haben keine Größe; sobald sie (wieder) sichtbar werden, zum aktuellen Bild scrollen
    const container = this.scrollContainerRef.nativeElement;
    this.sizeObserver = new ResizeObserver(() => {
      if (this.mode !== 'scroll') return;
      if (container.clientHeight === 0) this.positioned = false;
      else if (!this.positioned) this.zone.run(() => this.startScrollMode());
    });
    this.sizeObserver.observe(container);
  }

  ngOnDestroy(): void {
    this.pageObserver?.disconnect();
    this.sizeObserver?.disconnect();
    this.stopKeys();
  }

  get imageSrc(): string | null {
    return this.sequence.currentSrc;
  }

  get images(): GalleryImage[] {
    return this.sequence.images;
  }

  /** Zuletzt fertig geladenes Bild; weicht es vom aktuellen ab, lädt dieses noch */
  loadedSrc: string | null = null;

  get imageLoading(): boolean {
    return this.mode !== 'scroll' && this.imageSrc !== null && this.imageSrc !== this.loadedSrc;
  }

  /** Höhe ergibt sich aus dem Seitenverhältnis, damit nichts verzerrt wird */
  get imageWidth(): number {
    return BASE_WIDTH * this.zoomLevel;
  }

  get hasPrev(): boolean {
    return this.sequence.hasPrev;
  }

  get hasNext(): boolean {
    return this.sequence.hasNext;
  }

  get positionText(): string {
    return this.sequence.positionText;
  }

  prevImage(): void {
    this.step(-1);
  }

  nextImage(): void {
    this.step(1);
  }

  /** Klick auf das Bild: in Leserichtung vorne weiter, hinten zurück */
  onImageClick(event: MouseEvent): void {
    const el = event.currentTarget as HTMLElement;
    const rightHalf = event.clientX - el.getBoundingClientRect().left >= el.offsetWidth / 2;
    this.step(rightHalf === (this.mode === 'ltr') ? 1 : -1);
  }

  /** Lesemodus wechseln und als neuen Standard merken */
  setMode(mode: GalleryMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    saveSetting(MODE_KEY, mode);
    this.pageObserver?.disconnect();
    this.cdr.detectChanges();
    if (mode === 'scroll') {
      this.startScrollMode();
    } else {
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }

  /** Seitenverhältnis gespeicherter Bilder als Platzhalter, damit die Endlos-Ansicht beim Laden nicht springt */
  ratio(index: number): string | null {
    const record = this.recordAt(index)?.record;
    return record?.width && record.height ? `${record.width} / ${record.height}` : null;
  }

  zoomIn(): void {
    this.setZoom(Math.min(this.zoomLevel + ZOOM_STEP, ZOOM_MAX));
  }

  zoomOut(): void {
    this.setZoom(Math.max(this.zoomLevel - ZOOM_STEP, ZOOM_MIN));
  }

  /** Strg + Mausrad: nach vorne = reinzoomen, nach hinten = rauszoomen */
  onWheel(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    event.deltaY < 0 ? this.zoomIn() : this.zoomOut();
  }

  resetZoom(): void {
    this.setZoom(ZOOM_DEFAULT);
  }

  /** Rechtsklick auf ein Bild (ohne `index`: das gezeigte): Kontextmenü an der Mausposition.
   *  Nur für gespeicherte Bilder – temporär eingelesene (Import) behalten das normale Menü. */
  openContextMenu(event: MouseEvent, index = this.sequence.currentIndex): void {
    if (!this.recordAt(index)) return;
    event.preventDefault();
    this.menuIndex = index;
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

  /** Nur das angeklickte Bild in einem neuen Tab öffnen (im Hintergrund, wie in der Galerie) */
  openImageInTab(): void {
    const target = this.recordAt(this.menuIndex);
    if (target) this.tabService.open(target.folder, [target.record], 0);
  }

  /** Datensatz und Ordner eines Bildes: im Tab aus dessen Ordner, in der Hauptansicht aus der
   *  geladenen Galerie; temporär eingelesene Bilder (Import) haben keinen */
  private recordAt(index: number): { folder: Folder; record: ImageRecord } | null {
    if (this.tab) {
      const record = this.tab.records[index];
      return record ? { folder: this.tab.folder, record } : null;
    }
    const folder = this.galleryState.folder;
    const record = this.galleryState.records[index];
    return this.imageViewService.source === 'db' && folder && record ? { folder, record } : null;
  }

  /** Zoomstufe setzen und als neuen Standard merken; in der Endlos-Ansicht beim Bild bleiben */
  private setZoom(level: number): void {
    this.zoomLevel = level;
    saveSetting(ZOOM_KEY, level);
    if (this.mode === 'scroll') {
      this.cdr.detectChanges();
      this.scrollToIndex(this.sequence.currentIndex);
    }
  }

  /** Zurück: zur Galerie (im Tab dessen eigene), oben beginnend */
  goBack(): void {
    if (this.tab) {
      this.tab.showGallery(false);
      return;
    }
    this.imageViewService.scrollToIndex = -1;
    this.imageViewService.clearSelection();
    this.location.back();
  }

  /** Schließen: zur Galerie (im Tab dessen eigene) an die zuletzt gezeigte Kachel.
   *  Der Tab selbst wird nur über die Tab-Leiste geschlossen. */
  close(): void {
    if (this.tab) {
      this.tab.showGallery(true);
      return;
    }
    this.imageViewService.scrollToIndex = this.imageViewService.currentIndex;
    this.imageViewService.clearSelection();
    this.location.back();
  }

  /** Pfeil links/rechts blättert wie die Pfeil-Knöpfe (rechts → links: links weiter), in der
   *  Endlos-Ansicht springt → zum nächsten und ← zum vorigen Bild. Nur in der sichtbaren Ansicht
   *  (Hauptansicht oder Tab) und nicht beim Tippen oder bei offenem Menü. */
  private onKeydown(event: KeyboardEvent): void {
    const arrow = horizontalArrow(event);
    if (arrow === 0 || !this.isVisible() || isTyping(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.mode === 'scroll') {
      this.scrollStep(arrow);
    } else {
      this.step(this.mode === 'rtl' ? -arrow : arrow);
    }
  }

  /** Endlos-Ansicht: zum nächsten bzw. vorigen Bild springen */
  private scrollStep(delta: number): void {
    const index = this.sequence.currentIndex + delta;
    if (index < 0 || index >= this.images.length) return;
    this.sequence.select(index);
    this.scrollToIndex(index);
  }

  /** Ausgeblendete Tabs bzw. die Hauptansicht hinter einem Tab (display: none) haben kein offsetParent */
  private isVisible(): boolean {
    return this.el.nativeElement.offsetParent !== null;
  }

  private step(delta: number): void {
    if (this.sequence.step(delta)) {
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }

  /** Endlos-Ansicht: zum aktuellen Bild scrollen und ab dann die Position mitführen. Wartet, bis
   *  die Ansicht sichtbar ist – sonst würde ein Hintergrund-Tab beim ersten Zeigen auf Bild 1 springen. */
  private startScrollMode(): void {
    const container = this.scrollContainerRef.nativeElement;
    this.positioned = container.clientHeight > 0;
    if (!this.positioned) return;
    this.scrollToIndex(this.sequence.currentIndex);
    this.pageObserver?.disconnect();
    this.pageObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (!visible || container.clientHeight === 0) return;
        const index = Number((visible.target as HTMLElement).dataset['index']);
        this.zone.run(() => this.sequence.select(index));
      },
      { root: container, rootMargin: '-50% 0px -50% 0px' },
    );
    container.querySelectorAll('[data-index]').forEach((img) => this.pageObserver!.observe(img));
  }

  private scrollToIndex(index: number): void {
    const target = this.scrollContainerRef.nativeElement.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (target) target.scrollIntoView({ block: 'start' });
  }
}
