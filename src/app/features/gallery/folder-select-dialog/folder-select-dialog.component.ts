import { Component, inject } from '@angular/core';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { DatabaseService, Folder, FolderSummary } from '../../../core/services/database.service';

export interface FolderDialogData {
  folders: FolderSummary[];
}

interface ArtistGroup {
  artist: string;
  folders: FolderSummary[];
}

/** Auswahl eines Ordners (Künstler + Titel) aus der Datenbank, nach Künstler gruppiert.
 *  Die Suche berücksichtigt Künstler, Titel und Tags; Vorschläge zeigen das Titelbild. */
@Component({
  selector: 'app-folder-select-dialog',
  imports: [
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatIconModule,
  ],
  templateUrl: './folder-select-dialog.component.html',
  styleUrl: './folder-select-dialog.component.scss',
})
export class FolderSelectDialogComponent {
  query = '';

  private readonly dialogRef =
    inject<MatDialogRef<FolderSelectDialogComponent, FolderSummary>>(MatDialogRef);
  private readonly databaseService = inject(DatabaseService);
  readonly data = inject<FolderDialogData>(MAT_DIALOG_DATA);

  /** Ordner, auf die alle eingegebenen Begriffe passen (je in Künstler, Titel oder einem Tag),
   *  nach Künstler gruppiert. „fantasy top“ findet also Ordner mit beiden Tags. */
  get groups(): ArtistGroup[] {
    const terms = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = new Map<string, FolderSummary[]>();
    for (const folder of this.data.folders) {
      const fields = [folder.artist, folder.title, ...folder.tags].map((f) => f.toLowerCase());
      const matches = terms.every((term) => fields.some((f) => f.includes(term)));
      if (!matches) continue;
      const list = groups.get(folder.artist) ?? [];
      list.push(folder);
      groups.set(folder.artist, list);
    }
    return [...groups].map(([artist, folders]) => ({ artist, folders }));
  }

  folderLabel(folder: Folder | null): string {
    return folder ? `${folder.artist} – ${folder.title}` : '';
  }

  coverUrl(folder: FolderSummary): string | null {
    return folder.coverHash ? this.databaseService.imageUrl(folder.coverHash, true) : null;
  }

  select(folder: FolderSummary): void {
    this.dialogRef.close(folder);
  }

  cancel(): void {
    this.dialogRef.close();
  }
}
