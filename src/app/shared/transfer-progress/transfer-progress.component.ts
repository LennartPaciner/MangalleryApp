import { Component, inject } from '@angular/core';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { DbTransferService } from '../../core/services/db-transfer.service';

/** Fortschritt des laufenden Exports, Imports oder Umzugs der Datenbank */
@Component({
  selector: 'app-transfer-progress',
  imports: [MatProgressBarModule],
  templateUrl: './transfer-progress.component.html',
  styleUrl: './transfer-progress.component.scss',
})
export class TransferProgressComponent {
  readonly transfer = inject(DbTransferService);
}
