import { Component, ElementRef, Input, OnInit, ViewChild, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ImageSequence, ImageViewService } from '../../core/services/image-view.service';
import { ViewerTab } from '../../core/services/tab.service';

const BASE_WIDTH = 1200;
const ZOOM_STEP = 0.25;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
/** Beim Öffnen leicht hineingezoomt (erste Stufe); „Zurücksetzen“ kehrt hierher zurück */
const ZOOM_DEFAULT = ZOOM_MIN + ZOOM_STEP;

/** Vollbildansicht mit Bildnavigation und Zoom.
 *  Als Route zeigt sie die Bilder der Hauptansicht, mit `tab` die eines Bild-Tabs. */
@Component({
  selector: 'app-image-view',
  imports: [MatIconModule, MatProgressSpinnerModule],
  templateUrl: './image-view.component.html',
  styleUrl: './image-view.component.scss',
})
export class ImageViewComponent implements OnInit {
  @ViewChild('scrollContainer') scrollContainerRef!: ElementRef<HTMLElement>;

  /** Gesetzt, wenn die Ansicht in einem Tab statt als Route angezeigt wird */
  @Input() tab?: ViewerTab;

  readonly defaultZoom = ZOOM_DEFAULT;
  zoomLevel = ZOOM_DEFAULT;

  private readonly imageViewService = inject(ImageViewService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  private get sequence(): ImageSequence {
    return this.tab ?? this.imageViewService;
  }

  ngOnInit(): void {
    if (!this.tab && !this.imageSrc) {
      this.router.navigate(['/']);
    }
  }

  get imageSrc(): string | null {
    return this.sequence.currentSrc;
  }

  /** Zuletzt fertig geladenes Bild; weicht es vom aktuellen ab, lädt dieses noch */
  loadedSrc: string | null = null;

  get imageLoading(): boolean {
    return this.imageSrc !== null && this.imageSrc !== this.loadedSrc;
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

  onImageClick(event: MouseEvent): void {
    const el = event.currentTarget as HTMLElement;
    const clickX = event.clientX - el.getBoundingClientRect().left;
    this.step(clickX >= el.offsetWidth / 2 ? 1 : -1);
  }

  zoomIn(): void {
    this.zoomLevel = Math.min(this.zoomLevel + ZOOM_STEP, ZOOM_MAX);
  }

  zoomOut(): void {
    this.zoomLevel = Math.max(this.zoomLevel - ZOOM_STEP, ZOOM_MIN);
  }

  /** Strg + Mausrad: nach vorne = reinzoomen, nach hinten = rauszoomen */
  onWheel(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    event.deltaY < 0 ? this.zoomIn() : this.zoomOut();
  }

  resetZoom(): void {
    this.zoomLevel = ZOOM_DEFAULT;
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

  private step(delta: number): void {
    if (this.sequence.step(delta)) {
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }
}
