import { Injectable } from '@angular/core';
import { Folder, ImageRecord } from './database.service';

/** Hält den Galerie-Zustand in-memory, damit er Navigationen (z. B. Vollbild) überlebt.
 *  Beim Neustart der Anwendung ist er automatisch leer. */
@Injectable({ providedIn: 'root' })
export class GalleryStateService {
  records: ImageRecord[] = [];
  folder: Folder | null = null;
  /** Ordner wird gerade aus der DB gelöscht – hier statt in der Komponente, damit Ladeanzeige
   *  und gesperrte Buttons auch nach Wegnavigieren und Zurückkehren noch stimmen */
  deleting = false;
}
