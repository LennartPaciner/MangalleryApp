import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir, readFile } from '@tauri-apps/plugin-fs';

export interface GalleryImage {
  src: string;
  name: string;
}

const IMAGE_EXTENSIONS = /\.(jpg|jpeg|png|webp)$/i;

@Injectable({ providedIn: 'root' })
export class ImageViewService {
  readonly openFilePicker$ = new Subject<void>();
  readonly openDbPicker$ = new Subject<void>();

  images: GalleryImage[] = [];
  folderName = '';
  /** Herkunft der aktuell geladenen Bilder: 'db' (Galerie) oder 'local' (temporär eingelesen) */
  source: 'db' | 'local' | '' = '';
  currentIndex = -1;
  scrollToIndex = -1;

  get currentSrc(): string | null {
    return this.images[this.currentIndex]?.src ?? null;
  }

  get hasPrev(): boolean {
    return this.currentIndex > 0;
  }

  get hasNext(): boolean {
    return this.currentIndex >= 0 && this.currentIndex < this.images.length - 1;
  }

  get positionText(): string {
    const total = this.images.length;
    if (this.currentIndex < 0 || total === 0) return '';
    return `${this.currentIndex + 1} / ${total}`;
  }

  selectBySrc(src: string): void {
    this.currentIndex = this.images.findIndex((i) => i.src === src);
  }

  clearSelection(): void {
    this.currentIndex = -1;
  }

  /** Verschiebt den aktuellen Index um `delta` (z. B. +1 oder -1). */
  step(delta: number): boolean {
    const next = this.currentIndex + delta;
    if (next < 0 || next >= this.images.length) return false;
    this.currentIndex = next;
    return true;
  }

  revokeAll(): void {
    for (const { src } of this.images) {
      if (src.startsWith('blob:')) URL.revokeObjectURL(src);
    }
    this.images = [];
    this.folderName = '';
    this.source = '';
  }

  triggerFilePicker(): void {
    this.openFilePicker$.next();
  }

  triggerDbPicker(): void {
    this.openDbPicker$.next();
  }

  /** Tauri-nativer Ordner-Picker: lädt alle Bilder aus dem ausgewählten Ordner. */
  async pickAndLoadFolder(): Promise<void> {
    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Bildordner auswählen',
    });
    if (!selected) return;

    const folderPath = selected as string;
    const folderName = folderPath.replace(/\\/g, '/').split('/').pop() ?? '';
    const sep = folderPath.endsWith('\\') || folderPath.endsWith('/') ? '' : '/';

    const entries = await readDir(folderPath);
    const imageEntries = entries
      .filter((e) => IMAGE_EXTENSIONS.test(e.name ?? ''))
      .sort((a, b) =>
        (a.name ?? '').localeCompare(b.name ?? '', undefined, { numeric: true, sensitivity: 'base' }),
      );

    const loaded = await Promise.all(
      imageEntries.map(async (entry) => {
        const data = await readFile(`${folderPath}${sep}${entry.name}`);
        return { src: URL.createObjectURL(new Blob([data])), name: entry.name ?? '' };
      }),
    );

    this.revokeAll();
    this.folderName = folderName;
    this.images = loaded;
    this.source = 'local';

    console.log('[ImageViewService] Ordner:', folderName, '| Bilder:', loaded.length);
  }
}
