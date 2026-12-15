import { Component, ViewChild, inject } from '@angular/core';
import { COMMA, ENTER } from '@angular/cdk/keycodes';
import { FormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
  MatAutocompleteTrigger,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatChipInputEvent, MatChipsModule } from '@angular/material/chips';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { FolderKind, FolderSummary } from '../../../core/services/database.service';

export interface SaveDialogData {
  artist: string;
  title: string;
  /** Was gespeichert wird: Galerie (Standard) oder Manga-Werk */
  kind?: FolderKind;
  /** Vorhandene Ordner: Künstler-Vorschläge und Hinweis auf Ergänzen eines bestehenden Ordners */
  folders: FolderSummary[];
  /** Vorhandene Tags als Vorschläge */
  knownTags: string[];
}

/** Höchstzahl der Künstler-Vorschläge, damit die Liste bei vielen Künstlern schnell bleibt */
const MAX_ARTIST_SUGGESTIONS = 50;

/** Vorhandener Künstler mit Anzahl seiner Ordner */
interface KnownArtist {
  name: string;
  folderCount: number;
}

export interface SaveDialogResult {
  artist: string;
  title: string;
  tags: string[];
}

@Component({
  selector: 'app-save-dialog',
  imports: [
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatChipsModule,
    MatAutocompleteModule,
    MatIconModule,
  ],
  templateUrl: './save-dialog.component.html',
  styleUrl: './save-dialog.component.scss',
})
export class SaveDialogComponent {
  @ViewChild('tagInput', { read: MatAutocompleteTrigger }) private tagAutocomplete!: MatAutocompleteTrigger;

  artist: string;
  title: string;
  tags: string[] = [];
  /** Aktuell eingetippter, noch nicht übernommener Tag */
  tagQuery = '';
  readonly separatorKeys = [ENTER, COMMA];

  readonly data = inject<SaveDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef =
    inject<MatDialogRef<SaveDialogComponent, SaveDialogResult>>(MatDialogRef);

  /** Alle Künstler alphabetisch (Groß-/Kleinschreibung zählt, wie in der Datenbank) */
  private readonly knownArtists: KnownArtist[];

  constructor() {
    this.artist = this.data.artist;
    this.title = this.data.title;

    const counts = new Map<string, number>();
    for (const f of this.data.folders) counts.set(f.artist, (counts.get(f.artist) ?? 0) + 1);
    this.knownArtists = [...counts]
      .map(([name, folderCount]) => ({ name, folderCount }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  get isValid(): boolean {
    return (
      this.artist.trim().length > 0 &&
      this.title.trim().length > 0 &&
      !this.kindConflict &&
      (!this.needsTag || this.hasAnyTag)
    );
  }

  get isManga(): boolean {
    return this.data.kind === 'manga';
  }

  /** Neue Galerien (und bestehende ohne Tags) brauchen mindestens einen Tag; bei Mangas sind Tags freiwillig */
  get needsTag(): boolean {
    return !this.isManga && !this.existingFolder?.tags.length;
  }

  /** Unter Künstler + Titel gibt es schon die andere Art (Galerie statt Manga oder umgekehrt) */
  get kindConflict(): boolean {
    const existing = this.existingFolder;
    return !!existing && existing.kind !== (this.data.kind ?? 'gallery');
  }

  /** Gewählt oder eingetippt (wird beim Speichern übernommen) */
  get hasAnyTag(): boolean {
    return this.tags.length > 0 || this.tagQuery.trim().length > 0;
  }

  /** Bereits gespeicherter Ordner mit gleichem Künstler + Titel – Bilder und Tags werden ergänzt */
  get existingFolder(): FolderSummary | undefined {
    const artist = this.artist.trim();
    const title = this.title.trim();
    return this.data.folders.find((f) => f.artist === artist && f.title === title);
  }

  /** Vorhandene Künstler, die die Eingabe enthalten (ohne Groß-/Kleinschreibung), Treffer am
   *  Anfang zuerst; erst ab dem ersten Zeichen, damit die Liste nicht schon beim Öffnen aufgeht.
   *  Der exakt eingegebene Künstler fehlt, sonst bliebe die Liste nach der Auswahl offen. */
  get suggestedArtists(): KnownArtist[] {
    const input = this.artist.trim();
    const q = input.toLowerCase();
    if (!q) return [];
    const matches = this.knownArtists.filter((a) => a.name !== input && a.name.toLowerCase().includes(q));
    const prefix = matches.filter((a) => a.name.toLowerCase().startsWith(q));
    const inner = matches.filter((a) => !a.name.toLowerCase().startsWith(q));
    return [...prefix, ...inner].slice(0, MAX_ARTIST_SUGGESTIONS);
  }

  /** Vorhandener Künstler, der sich nur in Groß-/Kleinschreibung von der Eingabe unterscheidet –
   *  die Eingabe würde sonst einen zweiten Künstler anlegen */
  get artistCaseVariant(): string | undefined {
    const input = this.artist.trim();
    if (!input || this.knownArtists.some((a) => a.name === input)) return undefined;
    return this.knownArtists.find((a) => a.name.toLowerCase() === input.toLowerCase())?.name;
  }

  /** Vorhandene Tags, die zur Eingabe passen und noch nicht gewählt sind */
  get suggestedTags(): string[] {
    const q = this.tagQuery.trim().toLowerCase();
    return this.data.knownTags.filter((t) => !this.hasTag(t) && t.toLowerCase().includes(q));
  }

  /** Enter oder Komma übernimmt den eingetippten Tag – außer ein Vorschlag ist markiert, dann gilt dieser */
  addTag(event: MatChipInputEvent): void {
    if (this.tagAutocomplete.activeOption) return;
    this.pushTag(event.value);
    event.chipInput.clear();
    this.tagQuery = '';
  }

  selectTag(event: MatAutocompleteSelectedEvent, input: HTMLInputElement): void {
    this.pushTag(event.option.value);
    input.value = '';
    this.tagQuery = '';
  }

  removeTag(tag: string): void {
    this.tags = this.tags.filter((t) => t !== tag);
  }

  cancel(): void {
    this.dialogRef.close();
  }

  save(): void {
    if (!this.isValid) return;
    this.pushTag(this.tagQuery); // noch nicht mit Enter bestätigten Tag mitnehmen
    this.dialogRef.close({ artist: this.artist.trim(), title: this.title.trim(), tags: this.tags });
  }

  /** Groß-/Kleinschreibung zählt nicht, wie in der Datenbank */
  private hasTag(tag: string): boolean {
    return this.tags.some((t) => t.toLowerCase() === tag.toLowerCase());
  }

  private pushTag(value: string): void {
    const tag = value.trim();
    if (tag && !this.hasTag(tag)) this.tags = [...this.tags, tag];
  }
}
