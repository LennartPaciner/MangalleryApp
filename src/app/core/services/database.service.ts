import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

export interface ImageRecord {
  id: number;
  file_name: string;
  added_at: string;
  width: number | null;
  height: number | null;
  file_size: number | null;
  tags: string | null;
}

export interface SaveResult {
  id: number;
  isDuplicate: boolean;
}

@Injectable({ providedIn: 'root' })
export class DatabaseService {
  /** Alle gespeicherten Bilder laden (ohne Binärdaten) */
  getImages(): Promise<ImageRecord[]> {
    return invoke<ImageRecord[]>('get_images');
  }

  /** Bild als komprimiertes JPEG (base64) in die Datenbank speichern */
  saveImage(
    fileName: string,
    width: number | null,
    height: number | null,
    fileSize: number | null,
    imageData: string,
    tags?: string,
  ): Promise<SaveResult> {
    return invoke<SaveResult>('save_image', {
      fileName,
      width,
      height,
      fileSize,
      imageData,
      tags: tags ?? null,
    });
  }

  /** Binärdaten eines einzelnen Bildes als base64-String laden */
  getImageData(id: number): Promise<string> {
    return invoke<string>('get_image_data', { id });
  }

  /** Bild anhand der ID löschen */
  deleteImage(id: number): Promise<void> {
    return invoke<void>('delete_image', { id });
  }
}
