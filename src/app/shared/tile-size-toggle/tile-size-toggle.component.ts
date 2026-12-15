import { Component, inject } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { TileSizeService } from '../../core/services/tile-size.service';

/** Umschalter zwischen großen Titelbildern und der kompakten Ansicht (kleine Vorschaubilder,
 *  Titel und Künstler nur beim Drüberfahren) – für die Übersichtsseiten */
@Component({
  selector: 'app-tile-size-toggle',
  imports: [MatButtonToggleModule, MatIconModule],
  template: `
    <mat-button-toggle-group
      hideSingleSelectionIndicator
      aria-label="Ansicht"
      [value]="tileSize.compact"
      (change)="tileSize.compact = $event.value"
    >
      <mat-button-toggle [value]="false" title="Große Titelbilder mit Titel">
        <mat-icon>grid_view</mat-icon>
      </mat-button-toggle>
      <mat-button-toggle [value]="true" title="Kompakte Ansicht: kleine Vorschaubilder, Titel beim Drüberfahren">
        <mat-icon>apps</mat-icon>
      </mat-button-toggle>
    </mat-button-toggle-group>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex-shrink: 0;
    }
  `,
})
export class TileSizeToggleComponent {
  readonly tileSize = inject(TileSizeService);
}
