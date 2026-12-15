import { Component, Input } from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

/** Ladeanzeige für leere Ansichten: Spinner mit Hinweistext (Inhalt).
 *  Mit `progress` (0–100) zeigt der Spinner den Fortschritt, sonst dreht er endlos. */
@Component({
  selector: 'app-loading-hint',
  imports: [MatProgressSpinnerModule],
  templateUrl: './loading-hint.component.html',
  styleUrl: './loading-hint.component.scss',
  host: { role: 'status' },
})
export class LoadingHintComponent {
  @Input() progress: number | null = null;
}
