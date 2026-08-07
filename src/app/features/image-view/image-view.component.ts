import { Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ImageViewService } from '../../core/services/image-view.service';

const BASE_WIDTH = 1200;
const BASE_HEIGHT = 1800;
const ZOOM_STEP = 0.25;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;

/** Vollbildansicht mit Bildnavigation und Zoom. */
@Component({
  selector: 'app-image-view',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './image-view.component.html',
  styleUrl: './image-view.component.scss',
})
export class ImageViewComponent implements OnInit {
  @ViewChild('scrollContainer') scrollContainerRef!: ElementRef<HTMLElement>;

  zoomLevel = 1;

  private readonly imageViewService = inject(ImageViewService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  ngOnInit(): void {
    if (!this.imageSrc) {
      this.router.navigate(['/']);
    }
  }

  get imageSrc(): string | null {
    return this.imageViewService.currentSrc;
  }

  get imageWidth(): number {
    return BASE_WIDTH * this.zoomLevel;
  }

  get imageHeight(): number {
    return BASE_HEIGHT * this.zoomLevel;
  }

  get hasPrev(): boolean {
    return this.imageViewService.hasPrev;
  }

  get hasNext(): boolean {
    return this.imageViewService.hasNext;
  }

  get positionText(): string {
    return this.imageViewService.positionText;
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
    this.zoomLevel = 1;
  }

  goBack(): void {
    this.imageViewService.scrollToIndex = -1;
    this.imageViewService.clearSelection();
    this.location.back();
  }

  close(): void {
    this.imageViewService.scrollToIndex = this.imageViewService.currentIndex;
    this.imageViewService.clearSelection();
    this.location.back();
  }

  private step(delta: number): void {
    if (this.imageViewService.step(delta)) {
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }
}
