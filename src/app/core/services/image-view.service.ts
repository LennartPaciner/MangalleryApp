import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ImageViewService {
  private _src: string | null = null;
  readonly openFilePicker$ = new Subject<void>();

  imageSrcs: string[] = [];
  navigatingToFullscreen = false;
  currentIndex = -1;
  scrollToIndex = -1;

  set(src: string): void {
    this._src = src;
    this.currentIndex = this.imageSrcs.indexOf(src);
  }

  get(): string | null {
    return this._src;
  }

  clear(): void {
    this._src = null;
  }

  revokeAll(): void {
    this.imageSrcs.forEach((src) => {
      if (src.startsWith('blob:')) {
        URL.revokeObjectURL(src);
      }
    });
    this.imageSrcs = [];
  }

  triggerFilePicker(): void {
    this.openFilePicker$.next();
  }
}
