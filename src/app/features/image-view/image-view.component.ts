import { Component, ElementRef, OnInit, ViewChild } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ImageViewService } from '../../core/services/image-view.service';

@Component({
  selector: 'app-image-view',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './image-view.component.html',
  styleUrl: './image-view.component.css',
})
export class ImageViewComponent implements OnInit {
  @ViewChild('scrollContainer') scrollContainerRef!: ElementRef<HTMLElement>;
  imageSrc: string | null = null;
  zoomLevel = 1;
  private baseWidth = 1200;
  private baseHeight = 1800;

  get imageWidth(): number {
    return this.baseWidth * this.zoomLevel;
  }

  get imageHeight(): number {
    return this.baseHeight * this.zoomLevel;
  }

  constructor(
    private imageViewService: ImageViewService,
    private router: Router,
    private location: Location,
  ) {}

  ngOnInit(): void {
    this.imageSrc = this.imageViewService.get();
    if (!this.imageSrc) {
      this.router.navigate(['/']);
    }
  }

  onImageClick(event: MouseEvent): void {
    const el = event.currentTarget as HTMLElement;
    const clickX = event.clientX - el.getBoundingClientRect().left;
    const half = el.offsetWidth / 2;
    const srcs = this.imageViewService.imageSrcs;
    const idx = this.imageViewService.currentIndex;
    if (clickX >= half) {
      if (idx < srcs.length - 1) {
        this.imageViewService.set(srcs[idx + 1]);
        this.imageSrc = srcs[idx + 1];
        this.scrollContainerRef.nativeElement.scrollTop = 0;
      }
    } else {
      if (idx > 0) {
        this.imageViewService.set(srcs[idx - 1]);
        this.imageSrc = srcs[idx - 1];
        this.scrollContainerRef.nativeElement.scrollTop = 0;
      }
    }
  }

  get hasPrev(): boolean {
    return this.imageViewService.currentIndex > 0;
  }

  get hasNext(): boolean {
    const idx = this.imageViewService.currentIndex;
    return idx < this.imageViewService.imageSrcs.length - 1;
  }

  prevImage(): void {
    const srcs = this.imageViewService.imageSrcs;
    const idx = this.imageViewService.currentIndex;
    if (idx > 0) {
      this.imageViewService.set(srcs[idx - 1]);
      this.imageSrc = srcs[idx - 1];
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }

  nextImage(): void {
    const srcs = this.imageViewService.imageSrcs;
    const idx = this.imageViewService.currentIndex;
    if (idx < srcs.length - 1) {
      this.imageViewService.set(srcs[idx + 1]);
      this.imageSrc = srcs[idx + 1];
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }

  get positionText(): string {
    const idx = this.imageViewService.currentIndex;
    const total = this.imageViewService.imageSrcs.length;
    if (idx < 0 || total === 0) return '';
    return `${idx + 1} / ${total}`;
  }

  zoomIn(): void {
    this.zoomLevel = Math.min(this.zoomLevel + 0.25, 3);
  }

  resetZoom(): void {
    this.zoomLevel = 1;
  }

  goBack(): void {
    this.imageViewService.scrollToIndex = -1;
    this.imageViewService.clear();
    this.location.back();
  }

  close(): void {
    this.imageViewService.scrollToIndex = this.imageViewService.currentIndex;
    this.imageViewService.clear();
    this.location.back();
  }
}
