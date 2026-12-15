import { Component, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ArtistStats, DatabaseService } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { formatSize } from '../../core/utils/format.utils';
import { MiddleClickDirective } from '../../shared/middle-click.directive';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';

/** „Alle“ zeigt zunächst so viele Künstler, auf Wunsch dann alle */
const PAGE_SIZE = 10;
/** Alphabet-Leiste; „#“ steht für Künstler, die nicht mit einem Buchstaben beginnen */
const ALPHABET = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];

/** Anfangsbuchstabe für die Alphabet-Leiste: A–Z (Umlaute beim Grundbuchstaben), sonst „#“ –
 *  wie bei den Tags im Backend */
function initial(name: string): string {
  const first = name.charAt(0).toLowerCase();
  const umlaut: Record<string, string> = { ä: 'A', ö: 'O', ü: 'U', ß: 'S' };
  if (umlaut[first]) return umlaut[first];
  return /^[a-z]$/.test(first) ? first.toUpperCase() : '#';
}

/** Alle Künstler mit Filter nach Anfangsbuchstabe und Suche. Klick öffnet die Ordner eines
 *  Künstlers in einem neuen Tab; darunter Titel, Bilder und Speicherbedarf je Künstler. */
@Component({
  selector: 'app-artists',
  imports: [
    FormsModule,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MiddleClickDirective,
    LoadingHintComponent,
  ],
  templateUrl: './artists.component.html',
  styleUrl: './artists.component.scss',
})
export class ArtistsComponent implements OnInit {
  readonly alphabet = ALPHABET;
  readonly formatSize = formatSize;

  /** Alle Künstler, nach Name sortiert */
  artists: ArtistStats[] = [];
  /** Künstler, die zum aktuellen Filter passen (Tabelle zeigt alle davon) */
  matching: ArtistStats[] = [];
  /** Dieselben Künstler in der Reihenfolge der Chips */
  private chipOrder: ArtistStats[] = [];
  /** Anfangsbuchstaben, zu denen es Künstler gibt */
  letters = new Set<string>();
  /** Gewählter Anfangsbuchstabe, null = alle */
  letter: string | null = null;
  search = '';
  /** Bei „Alle“ wurden alle Künstler aufgeklappt; bleibt bis zum nächsten Filterwechsel */
  showAll = false;
  loaded = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);

  /** Angezeigte Chips: bei „Alle“ zunächst nur die ersten, bei Buchstabe oder Suche alle Treffer */
  get chips(): ArtistStats[] {
    return this.paged ? this.chipOrder.slice(0, PAGE_SIZE) : this.chipOrder;
  }

  get remaining(): number {
    return this.matching.length - this.chips.length;
  }

  private get paged(): boolean {
    return this.letter === null && !this.search.trim() && !this.showAll;
  }

  constructor() {
    // Ordner wurden anderswo gelöscht o. Ä.: Anzahlen aktualisieren
    this.databaseService.tagsChanged$.pipe(takeUntilDestroyed()).subscribe(() => this.load());
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  async load(): Promise<void> {
    const info = await this.databaseService.getDbInfo();
    this.artists = info.artists;
    this.letters = new Set(this.artists.map((a) => initial(a.artist)));
    this.loaded = true;
    this.applyFilter();
  }

  selectLetter(letter: string | null): void {
    this.letter = letter;
    this.search = '';
    this.showAll = false;
    this.applyFilter();
  }

  /** Die Suche läuft über alle Künstler, unabhängig vom gewählten Buchstaben */
  onSearch(value: string): void {
    this.search = value;
    this.letter = null;
    this.showAll = false;
    this.applyFilter();
  }

  /** Alle übrigen Künstler auf einmal anzeigen */
  loadAll(): void {
    this.showAll = true;
  }

  openGallery(stats: ArtistStats): void {
    this.tabService.openArtist(stats.artist);
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openGalleryInBackground(stats: ArtistStats): void {
    this.tabService.openArtist(stats.artist, false);
  }

  private applyFilter(): void {
    const search = this.search.trim().toLowerCase();
    this.matching = this.artists.filter(
      (a) =>
        (this.letter === null || initial(a.artist) === this.letter) &&
        (!search || a.artist.toLowerCase().includes(search)),
    );
    // Bei „Alle“ (auch mit Suche) die Künstler mit den meisten Ordnern zuerst – wie bei den Tags.
    // Stabil: bei gleicher Anzahl bleibt die alphabetische Reihenfolge; die Tabelle bleibt alphabetisch.
    this.chipOrder =
      this.letter === null ? [...this.matching].sort((a, b) => b.titleCount - a.titleCount) : this.matching;
  }
}
