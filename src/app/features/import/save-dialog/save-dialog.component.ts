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
import { FolderSummary } from '../../../core/services/database.service';

export interface SaveDialogData {
  artist: string;
  title: string;
  /** Vorhandene Ordner, um auf Ergänzen eines bestehenden Ordners hinzuweisen */
  folders: FolderSummary[];
  /** Vorhandene Tags als Vorschläge */
  knownTags: string[];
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
  @ViewChild(MatAutocompleteTrigger) private tagAutocomplete!: MatAutocompleteTrigger;

  artist: string;
  title: string;
  tags: string[] = [];
  /** Aktuell eingetippter, noch nicht übernommener Tag */
  tagQuery = '';
  readonly separatorKeys = [ENTER, COMMA];

  readonly data = inject<SaveDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef =
    inject<MatDialogRef<SaveDialogComponent, SaveDialogResult>>(MatDialogRef);

  constructor() {
    this.artist = this.data.artist;
    this.title = this.data.title;
  }

  get isValid(): boolean {
    return (
      this.artist.trim().length > 0 &&
      this.title.trim().length > 0 &&
      (!this.needsTag || this.hasAnyTag)
    );
  }

  /** Neue Ordner (und bestehende ohne Tags) brauchen mindestens einen Tag */
  get needsTag(): boolean {
    return !this.existingFolder?.tags.length;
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
