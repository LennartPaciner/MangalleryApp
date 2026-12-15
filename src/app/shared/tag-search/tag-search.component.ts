import { Component, ElementRef, ViewChild, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
  MatAutocompleteTrigger,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { DatabaseService, TagInfo } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';

/** Mehr Vorschläge machen die Liste unübersichtlich und langsam */
const MAX_SUGGESTIONS = 50;

/** Suchleiste in der oberen Leiste: vorhandene Tags wählen (mit Vorschlägen wie bei „Tags
 *  bearbeiten“) und per Enter oder Lupe suchen. Die Ergebnisse zeigt die Seite /search in der
 *  Hauptansicht; die gewählten Tags bleiben stehen, um die Suche zu verfeinern. */
@Component({
  selector: 'app-tag-search',
  imports: [MatAutocompleteModule, MatButtonModule, MatChipsModule, MatIconModule],
  templateUrl: './tag-search.component.html',
  styleUrl: './tag-search.component.scss',
})
export class TagSearchComponent {
  @ViewChild(MatAutocompleteTrigger) private autocomplete!: MatAutocompleteTrigger;
  @ViewChild('input') private input!: ElementRef<HTMLInputElement>;

  /** Gewählte Tags in Reihenfolge der Auswahl */
  selected: TagInfo[] = [];
  /** Aktuell eingetippter Text */
  query = '';

  private allTags: TagInfo[] = [];
  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  private readonly router = inject(Router);

  /** Noch nicht gewählte Tags, die zur Eingabe passen; Treffer am Anfang des Namens zuerst */
  get suggestions(): TagInfo[] {
    const q = this.query.trim().toLowerCase();
    const open = this.allTags.filter((t) => !this.isSelected(t) && t.name.toLowerCase().includes(q));
    const starts = open.filter((t) => t.name.toLowerCase().startsWith(q));
    const rest = open.filter((t) => !t.name.toLowerCase().startsWith(q));
    return [...starts, ...rest].slice(0, MAX_SUGGESTIONS);
  }

  /** Eingetippter Text passt auf keinen Tag */
  get noMatch(): boolean {
    return this.query.trim().length > 0 && this.suggestions.length === 0;
  }

  /** Tags bei jedem Fokus neu laden: anderswo angelegte oder umbenannte sind so sofort dabei */
  async onFocus(): Promise<void> {
    this.allTags = await this.databaseService.getTags();
  }

  /** Enter übernimmt einen markierten Vorschlag (das erledigt das Autocomplete), sonst wird
   *  gesucht – ein exakt eingetippter Tag wird vorher noch übernommen */
  onEnter(event: Event): void {
    if (event.defaultPrevented || this.autocomplete.activeOption) return;
    const name = this.query.trim().toLowerCase();
    const tag = this.allTags.find((t) => t.name.toLowerCase() === name);
    if (tag) this.add(tag);
    this.search();
  }

  onSelected(event: MatAutocompleteSelectedEvent): void {
    this.add(event.option.value);
  }

  /** Rücktaste im leeren Feld entfernt den zuletzt gewählten Tag */
  onBackspace(): void {
    if (!this.input.nativeElement.value && this.selected.length > 0) {
      this.selected = this.selected.slice(0, -1);
    }
  }

  remove(tag: TagInfo): void {
    this.selected = this.selected.filter((t) => t.id !== tag.id);
  }

  /** Alle gewählten Tags und den eingetippten Text entfernen; die angezeigten Ergebnisse bleiben */
  clear(): void {
    this.selected = [];
    this.query = '';
    this.input.nativeElement.value = '';
  }

  /** Ergebnisse in der Hauptansicht zeigen (auch wenn gerade ein Tab aktiv ist) */
  search(): void {
    if (this.selected.length === 0) return;
    this.autocomplete.closePanel();
    this.tabService.activate(null);
    this.router.navigate(['/search'], { queryParams: { tag: this.selected.map((t) => t.name) } });
  }

  private isSelected(tag: TagInfo): boolean {
    return this.selected.some((t) => t.id === tag.id);
  }

  private add(tag: TagInfo): void {
    if (!this.isSelected(tag)) this.selected = [...this.selected, tag];
    this.query = '';
    this.input.nativeElement.value = '';
  }
}
