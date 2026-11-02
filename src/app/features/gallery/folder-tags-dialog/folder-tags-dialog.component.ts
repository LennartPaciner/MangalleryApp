import { Component, ViewChild, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
  MatAutocompleteTrigger,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSliderModule } from '@angular/material/slider';
import {
  DEFAULT_TAG_WEIGHT,
  DatabaseService,
  Folder,
  FolderTag,
  MAX_TAG_WEIGHT,
  MIN_TAG_WEIGHT,
  TagInfo,
} from '../../../core/services/database.service';

export interface FolderTagsDialogData {
  folder: Folder;
  allTags: TagInfo[];
  /** Bereits zugeordnete Tags mit Gewicht */
  assigned: FolderTag[];
}

/** Ein gesetzter Tag mit seinem Gewicht für diesen Ordner */
interface WeightedTag {
  tag: TagInfo;
  weight: number;
}

/** Tags eines Ordners bearbeiten: vorhandene Tags hinzufügen oder entfernen und je Tag ein
 *  Gewicht von 1–10 vergeben. Neue Tags werden nur auf der Tags-Seite angelegt.
 *  Mindestens ein Tag muss bleiben, sonst wird das Speichern blockiert.
 *  Speichert selbst und bleibt bei einem Fehler offen (z. B. Top-Tag bereits 1000 Ordnern
 *  zugeordnet); schließt nach Erfolg mit den Namen der gespeicherten Tags. */
@Component({
  selector: 'app-folder-tags-dialog',
  imports: [
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatAutocompleteModule,
    MatIconModule,
    MatSliderModule,
  ],
  templateUrl: './folder-tags-dialog.component.html',
  styleUrl: './folder-tags-dialog.component.scss',
})
export class FolderTagsDialogComponent {
  @ViewChild(MatAutocompleteTrigger) private autocomplete!: MatAutocompleteTrigger;

  readonly minWeight = MIN_TAG_WEIGHT;
  readonly maxWeight = MAX_TAG_WEIGHT;
  readonly defaultWeight = DEFAULT_TAG_WEIGHT;

  readonly data = inject<FolderTagsDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef =
    inject<MatDialogRef<FolderTagsDialogComponent, string[]>>(MatDialogRef);
  private readonly databaseService = inject(DatabaseService);

  assigned: WeightedTag[];
  /** Aktuell eingetippter Suchtext */
  query = '';
  saving = false;
  error = '';

  constructor() {
    const weights = new Map(this.data.assigned.map((a) => [a.id, a.weight]));
    this.assigned = this.data.allTags
      .filter((t) => weights.has(t.id))
      .map((tag) => ({ tag, weight: weights.get(tag.id)! }));
  }

  /** Vorhandene, noch nicht gesetzte Tags, die zur Eingabe passen */
  get suggestions(): TagInfo[] {
    const q = this.query.trim().toLowerCase();
    return this.data.allTags.filter((t) => !this.isAssigned(t) && t.name.toLowerCase().includes(q));
  }

  /** Eingetippter Text passt auf keinen vorhandenen Tag */
  get noMatch(): boolean {
    return this.query.trim().length > 0 && this.suggestions.length === 0;
  }

  /** Enter: nur ein exakt passender vorhandener Tag wird übernommen.
   *  Ist ein Vorschlag markiert, übernimmt das Autocomplete. */
  onEnter(input: HTMLInputElement): void {
    if (this.autocomplete.activeOption) return;
    const name = input.value.trim().toLowerCase();
    const tag = this.suggestions.find((t) => t.name.toLowerCase() === name);
    if (!tag) return;
    this.add(tag);
    input.value = '';
  }

  onSelected(event: MatAutocompleteSelectedEvent, input: HTMLInputElement): void {
    this.add(event.option.value);
    input.value = '';
  }

  remove(entry: WeightedTag): void {
    this.assigned = this.assigned.filter((a) => a !== entry);
  }

  cancel(): void {
    this.dialogRef.close();
  }

  /** Ein Ordner behält immer mindestens einen Tag: ohne Tags wird nicht gespeichert */
  async save(): Promise<void> {
    if (this.assigned.length === 0) {
      this.error = 'Ein Ordner braucht mindestens einen Tag – den letzten Tag nicht entfernen oder einen anderen hinzufügen.';
      return;
    }
    this.saving = true;
    this.error = '';
    try {
      await this.databaseService.setFolderTags(
        this.data.folder,
        this.assigned.map((a) => ({ id: a.tag.id, weight: a.weight })),
      );
      this.dialogRef.close(this.assigned.map((a) => `${a.tag.name} (${a.weight})`));
    } catch (err) {
      this.error = String(err);
    } finally {
      this.saving = false;
    }
  }

  private isAssigned(tag: TagInfo): boolean {
    return this.assigned.some((a) => a.tag.id === tag.id);
  }

  /** Neu hinzugefügte Tags starten mit dem Standardgewicht */
  private add(tag: TagInfo): void {
    if (!this.isAssigned(tag)) this.assigned = [...this.assigned, { tag, weight: DEFAULT_TAG_WEIGHT }];
    this.query = '';
    this.error = '';
  }
}
