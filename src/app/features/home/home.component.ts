import { Component, OnInit, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { DatabaseService, FolderSummary } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { FolderTileComponent } from '../../shared/folder-tile/folder-tile.component';
import { MiddleClickDirective } from '../../shared/middle-click.directive';
import { LoadingHintComponent } from '../../shared/loading-hint/loading-hint.component';

/** So viele zufällige Ordner zeigt die Startseite höchstens */
const RANDOM_COUNT = 21;

/** Startseite: zufällige Auswahl getaggter Ordner als Titelbilder.
 *  Ein Klick öffnet den Ordner in einem neuen Tab, erst dort werden seine Bilder geladen. */
@Component({
  selector: 'app-home',
  imports: [MatButtonModule, MatIconModule, FolderTileComponent, MiddleClickDirective, LoadingHintComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
})
export class HomeComponent implements OnInit {
  readonly randomCount = RANDOM_COUNT;
  folders: FolderSummary[] = [];
  loading = false;
  /** Erste Auswahl geladen (vorher keinen Leer-Hinweis zeigen) */
  loaded = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);

  async ngOnInit(): Promise<void> {
    await this.shuffle();
  }

  /** Neue Zufallsauswahl ziehen */
  async shuffle(): Promise<void> {
    this.loading = true;
    try {
      this.folders = await this.databaseService.getRandomFolders(RANDOM_COUNT);
      this.loaded = true;
    } finally {
      this.loading = false;
    }
  }

  /** Linksklick: im neuen Tab öffnen und dorthin wechseln */
  open(folder: FolderSummary): void {
    this.tabService.openFolder(folder);
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openInBackground(folder: FolderSummary): void {
    this.tabService.openFolder(folder, false);
  }
}
