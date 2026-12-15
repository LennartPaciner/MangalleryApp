import { Injectable } from '@angular/core';

/** CSS-Klasse am Wurzelelement, solange die kompakte Ansicht aktiv ist (Stile in styles.css) */
const COMPACT_CLASS = 'compact-tiles';

/** Größe der Titelbilder in den Übersichten (Tag- und Künstler-Galerien, Tag-Suche, Mangas).
 *  Die gewählte Ansicht gilt für alle diese Übersichten und Tabs bis zum nächsten Umschalten.
 *  Bewusst nur im Speicher: nach dem Start der App ist immer die große Ansicht aktiv. */
@Injectable({ providedIn: 'root' })
export class TileSizeService {
  private compactValue = false;

  get compact(): boolean {
    return this.compactValue;
  }

  set compact(value: boolean) {
    this.compactValue = value;
    // Klasse am Wurzelelement statt an jedem Raster: so trifft sie auch das Vorschaubild beim
    // Drag & Drop, das außerhalb des Rasters an <body> hängt
    document.documentElement.classList.toggle(COMPACT_CLASS, value);
  }
}
