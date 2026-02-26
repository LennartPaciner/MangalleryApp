import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ImageViewService {
  private _src: string | null = null;
  readonly openFilePicker$ = new Subject<void>();

  imageSrcs: string[] = [];

  set(src: string): void {
    this._src = src;
  }

  get(): string | null {
    return this._src;
  }

  clear(): void {
    this._src = null;
  }

  triggerFilePicker(): void {
    this.openFilePicker$.next();
  }
}
