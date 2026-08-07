import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

export interface SaveDialogData {
  artist: string;
  title: string;
}

@Component({
  selector: 'app-save-dialog',
  imports: [FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule],
  templateUrl: './save-dialog.component.html',
  styleUrl: './save-dialog.component.scss',
})
export class SaveDialogComponent {
  artist: string;
  title: string;

  private readonly dialogRef =
    inject<MatDialogRef<SaveDialogComponent, SaveDialogData>>(MatDialogRef);

  constructor() {
    const data = inject<SaveDialogData>(MAT_DIALOG_DATA);
    this.artist = data.artist;
    this.title = data.title;
  }

  get isValid(): boolean {
    return this.artist.trim().length > 0 && this.title.trim().length > 0;
  }

  cancel(): void {
    this.dialogRef.close();
  }

  save(): void {
    if (!this.isValid) return;
    this.dialogRef.close({ artist: this.artist.trim(), title: this.title.trim() });
  }
}
