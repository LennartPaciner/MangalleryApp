import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

export interface ArtistDialogData {
  artists: string[];
}

@Component({
  selector: 'app-artist-select-dialog',
  imports: [
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatButtonModule,
  ],
  templateUrl: './artist-select-dialog.component.html',
  styleUrl: './artist-select-dialog.component.scss',
})
export class ArtistSelectDialogComponent {
  query = '';

  private readonly dialogRef =
    inject<MatDialogRef<ArtistSelectDialogComponent, string>>(MatDialogRef);
  readonly data = inject<ArtistDialogData>(MAT_DIALOG_DATA);

  get filteredArtists(): string[] {
    const q = this.query.trim().toLowerCase();
    if (!q) return this.data.artists;
    return this.data.artists.filter((a) => a.toLowerCase().includes(q));
  }

  select(artist: string): void {
    this.dialogRef.close(artist);
  }

  cancel(): void {
    this.dialogRef.close();
  }
}
