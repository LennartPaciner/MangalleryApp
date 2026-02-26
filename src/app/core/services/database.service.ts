import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

export interface ImageRecord {
  id: number;
  file_path: string;
  file_name: string;
  added_at: string;
  tags: string | null;
}

@Injectable({ providedIn: 'root' })
export class DatabaseService {
  /** Alle gespeicherten Bilder laden */
  getImages(): Promise<ImageRecord[]> {
    return invoke<ImageRecord[]>('get_images');
  }

  /** Bild in die Datenbank eintragen */
  addImage(filePath: string, fileName: string, tags?: string): Promise<number> {
    return invoke<number>('add_image', {
      file_path: filePath,
      file_name: fileName,
      tags: tags ?? null,
    });
  }

  /** Bild anhand der ID löschen */
  deleteImage(id: number): Promise<void> {
    return invoke<void>('delete_image', { id });
  }
}
