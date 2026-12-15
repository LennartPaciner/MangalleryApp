import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir, readFile } from '@tauri-apps/plugin-fs';
import { compareFileNames } from '../utils/image-file.utils';
import { scrollToTile } from '../utils/scroll.utils';
import type { LocalImageFile } from './save-job.service';

export interface GalleryImage {
  src: string;
  name: string;
  /** Pfad der Originaldatei (nur bei lokal eingelesenen Bildern) */
  path?: string;
}

/** Herkunft der Bilder: 'db' (Galerie) oder 'local' (temporär eingelesen) */
export type ImageSource = 'db' | 'local' | '';

/** Fortschritt beim Einlesen eines lokalen Ordners; `total` ist erst nach dem Auflisten bekannt */
export interface FolderLoadProgress {
  folderName: string;
  done: number;
  total: number | null;
}

const IMAGE_EXTENSIONS = /\.(jpg|jpeg|png|webp)$/i;

/** Bildfolge mit aktuellem Bild – Grundlage der Vollbildansicht (Hauptansicht und Tabs) */
export class ImageSequence {
  images: GalleryImage[] = [];
  currentIndex = -1;

  get current(): GalleryImage | null {
    return this.images[this.currentIndex] ?? null;
  }

  get currentSrc(): string | null {
    return this.current?.src ?? null;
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

  select(index: number): void {
    this.currentIndex = index;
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
}

@Injectable({ providedIn: 'root' })
export class ImageViewService extends ImageSequence {
  readonly openFilePicker$ = new Subject<void>();
  readonly openDbPicker$ = new Subject<void>();
  readonly deleteDbGallery$ = new Subject<void>();
  readonly updateDbGallery$ = new Subject<void>();

  folderName = '';
  source: ImageSource = '';
  scrollToIndex = -1;
  /** Gesetzt, solange ein lokaler Ordner eingelesen wird (die Ansicht ist bis dahin leer) */
  loadProgress: FolderLoadProgress | null = null;

  /** Ersetzt die aktuellen Bilder (alte lokale Blob-URLs werden freigegeben). */
  setImages(images: GalleryImage[], source: ImageSource, folderName = ''): void {
    this.clear();
    this.images = images;
    this.source = source;
    this.folderName = folderName;
  }

  /** Leert die Bilder. Nur lokal eingelesene Blob-URLs gehören diesem Service und
   *  werden freigegeben – die Galerie nutzt URLs des img-Protokolls. */
  clear(): void {
    if (this.source === 'local') {
      for (const { src } of this.images) URL.revokeObjectURL(src);
    }
    this.images = [];
    this.folderName = '';
    this.source = '';
    this.currentIndex = -1;
  }

  triggerFilePicker(): void {
    this.openFilePicker$.next();
  }

  triggerDbPicker(): void {
    this.openDbPicker$.next();
  }

  triggerDbDelete(): void {
    this.deleteDbGallery$.next();
  }

  triggerDbUpdate(): void {
    this.updateDbGallery$.next();
  }

  /** Nach Rückkehr aus dem Vollbild zur zuletzt betrachteten Kachel scrollen. */
  restoreScroll(host: HTMLElement): void {
    scrollToTile(host, this.scrollToIndex);
    this.scrollToIndex = -1;
  }

  /** Tauri-nativer Ordner-Picker: lädt alle Bilder aus dem ausgewählten Ordner. */
  async pickAndLoadFolder(): Promise<void> {
    if (this.loadProgress) return; // es wird bereits ein Ordner eingelesen

    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Bildordner auswählen',
    });
    if (!selected) return;

    const folderName = folderNameOf(selected);
    const progress: FolderLoadProgress = { folderName, done: 0, total: null };
    this.loadProgress = progress;
    try {
      const files = await listImageFiles(selected);
      progress.total = files.length;

      const loaded = await Promise.all(
        files.map(async ({ name, path }) => {
          const data = await readFile(path);
          progress.done++;
          return { src: URL.createObjectURL(new Blob([data])), name, path };
        }),
      );

      this.setImages(loaded, 'local', folderName);
    } finally {
      this.loadProgress = null;
    }
  }

  /** Tauri-nativer Ordner-Picker: listet die Bilddateien des gewählten Ordners auf, ohne sie
   *  einzulesen (z. B. zum Aktualisieren einer gespeicherten Galerie). `null` = abgebrochen. */
  async pickImageFolder(title: string): Promise<{ folderName: string; files: LocalImageFile[] } | null> {
    const selected = await open({ directory: true, multiple: false, title });
    if (!selected) return null;
    return { folderName: folderNameOf(selected), files: await listImageFiles(selected) };
  }
}

/** Letzter Teil eines Ordnerpfads */
function folderNameOf(folderPath: string): string {
  return folderPath.replace(/\\/g, '/').split('/').pop() ?? '';
}

/** Bilddateien eines Ordners in natürlicher Sortierung (Name und vollständiger Pfad) */
async function listImageFiles(folderPath: string): Promise<LocalImageFile[]> {
  const sep = folderPath.endsWith('\\') || folderPath.endsWith('/') ? '' : '/';
  const entries = await readDir(folderPath);
  return entries
    .filter((e) => IMAGE_EXTENSIONS.test(e.name))
    .sort((a, b) => compareFileNames(a.name, b.name))
    .map((e) => ({ name: e.name, path: `${folderPath}${sep}${e.name}` }));
}
