import { Injectable } from '@angular/core';
import { ImageRecord } from './database.service';

/** Hält den Galerie-Zustand in-memory, damit er Navigationen (z. B. Vollbild) überlebt.
 *  Beim Neustart der Anwendung ist er automatisch leer. */
@Injectable({ providedIn: 'root' })
export class GalleryStateService {
  records: ImageRecord[] = [];
  dataUrls = new Map<number, string>();
  selectedArtist = '';
}
