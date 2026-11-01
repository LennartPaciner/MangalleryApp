import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { SaveJobService, SaveState } from '../../core/services/save-job.service';

const RESULT_ICONS: Partial<Record<SaveState, string>> = {
  done: 'check_circle',
  cancelled: 'block',
  error: 'error',
};

/** Seitenübergreifende Anzeige des Speicherns in die Datenbank: Fortschritt mit Abbrechen,
 *  danach kurz das Ergebnis */
@Component({
  selector: 'app-save-progress',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule],
  templateUrl: './save-progress.component.html',
  styleUrl: './save-progress.component.scss',
})
export class SaveProgressComponent {
  readonly job = inject(SaveJobService);

  get resultIcon(): string {
    return RESULT_ICONS[this.job.state] ?? 'info';
  }
}
