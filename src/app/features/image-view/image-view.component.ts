import { Component, ElementRef, OnInit, ViewChild } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ImageViewService } from '../../core/services/image-view.service';
import { DatabaseService } from '../../core/services/database.service';

type SaveState = 'idle' | 'saving' | 'done' | 'error';

const BASE_WIDTH = 1200;
const BASE_HEIGHT = 1800;
const MAX_DIM = 2000;
const ZOOM_STEP = 0.25;
const ZOOM_MAX = 3;
const STATUS_RESET_MS = 3000;

@Component({
  selector: 'app-image-view',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './image-view.component.html',
  styleUrl: './image-view.component.css',
})
export class ImageViewComponent implements OnInit {
  @ViewChild('scrollContainer') scrollContainerRef!: ElementRef<HTMLElement>;

  zoomLevel = 1;
  saveState: SaveState = 'idle';
  saveMessage = '';

  constructor(
    private imageViewService: ImageViewService,
    private databaseService: DatabaseService,
    private router: Router,
    private location: Location,
  ) {}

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

  /** Alle geladenen Bilder komprimiert als WebP in die Datenbank speichern */
  async saveAllToDb(): Promise<void> {
    if (this.saveState === 'saving') return;
    this.saveState = 'saving';

    const { images, folderName } = this.imageViewService;
    console.log('[Save] count:', images.length, '| folder:', folderName);

    try {
      let newCount = 0;
      let dupCount = 0;
      for (let i = 0; i < images.length; i++) {
        const fileName = this.buildFileName(images[i].name, i, folderName);
        const { base64, width, height, fileSize } = await this.compressImage(images[i].src);
        const result = await this.databaseService.saveImage(fileName, width, height, fileSize, base64);
        result.isDuplicate ? dupCount++ : newCount++;
      }
      this.saveState = 'done';
      const parts: string[] = [];
      if (newCount > 0) parts.push(`${newCount} neu gespeichert`);
      if (dupCount > 0) parts.push(`${dupCount} bereits vorhanden`);
      this.saveMessage = parts.join(', ');
    } catch (err) {
      this.saveState = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      this.saveMessage = `Fehler: ${msg.slice(0, 80)}`;
      console.error('saveAllToDb:', err);
    } finally {
      setTimeout(() => {
        this.saveState = 'idle';
        this.saveMessage = '';
      }, STATUS_RESET_MS);
    }
  }

  private step(delta: number): void {
    if (this.imageViewService.step(delta)) {
      this.scrollContainerRef.nativeElement.scrollTop = 0;
    }
  }

  private buildFileName(rawName: string, index: number, folder: string): string {
    const safe = rawName?.trim() || `image_${index + 1}`;
    const dot = safe.lastIndexOf('.');
    const baseName = dot > 0 ? safe.slice(0, dot) : safe;
    return folder ? `${folder}_${baseName}` : baseName;
  }

  private compressImage(
    src: string,
  ): Promise<{ base64: string; width: number; height: number; fileSize: number }> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > MAX_DIM || h > MAX_DIM) {
          if (w >= h) {
            h = Math.round((h * MAX_DIM) / w);
            w = MAX_DIM;
          } else {
            w = Math.round((w * MAX_DIM) / h);
            h = MAX_DIM;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
        const base64 = canvas.toDataURL('image/webp', 0.8).split(',')[1];
        resolve({ base64, width: w, height: h, fileSize: Math.round(base64.length * 0.75) });
      };
      img.onerror = reject;
      img.src = src;
    });
  }
}
