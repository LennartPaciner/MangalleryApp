import { Component, Input, inject } from '@angular/core';
import { DatabaseService, FolderSummary } from '../../core/services/database.service';

/** Titelbild-Kachel eines Ordners in Galeriegröße (300 × 450 px) mit Künstler, Titel und
 *  Bildanzahl – auf der Startseite sowie in Tag- und Künstler-Galerien. Klicks behandelt die umgebende Ansicht. */
@Component({
  selector: 'app-folder-tile',
  templateUrl: './folder-tile.component.html',
  styleUrl: './folder-tile.component.scss',
  // Tooltip mit Künstler und Titel wie in der Manga-Übersicht (unten wird der Name ggf. abgeschnitten)
  host: { class: 'title-image', role: 'button', '[title]': 'folder.artist + " – " + folder.title' },
})
export class FolderTileComponent {
  @Input({ required: true }) folder!: FolderSummary;
  /** Gewicht als Abzeichen zeigen (Tag- und Künstler-Galerie) */
  @Input() showWeight = false;
  /** Tooltip des Gewicht-Abzeichens */
  @Input() weightHint = 'Gewicht des Tags für diesen Ordner';
  /** Platz in der Rangfolge (ab 1) als Abzeichen oben rechts, z. B. in der Tag-Galerie */
  @Input() rank: number | null = null;
  /** Tooltip des Platz-Abzeichens */
  @Input() rankHint = '';

  private readonly databaseService = inject(DatabaseService);

  get coverUrl(): string | null {
    return this.folder.coverHash ? this.databaseService.imageUrl(this.folder.coverHash, true) : null;
  }
}
