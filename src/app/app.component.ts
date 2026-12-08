import { Component, OnInit, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { ImageViewService } from './core/services/image-view.service';
import { GalleryStateService } from './core/services/gallery-state.service';
import { TabService } from './core/services/tab.service';
import { SaveJobService } from './core/services/save-job.service';
import { DbLocationService } from './core/services/db-location.service';
import { TOP_TAG } from './core/services/database.service';
import { ImageViewComponent } from './features/image-view/image-view.component';
import { GalleryGridComponent } from './features/gallery/gallery-grid/gallery-grid.component';
import { TabBarComponent } from './shared/tab-bar/tab-bar.component';
import { SaveProgressComponent } from './shared/save-progress/save-progress.component';
import { TagGalleryComponent } from './features/tag-gallery/tag-gallery.component';
import { ArtistGalleryComponent } from './features/artist-gallery/artist-gallery.component';
import { TagSearchComponent } from './shared/tag-search/tag-search.component';
import { LoadingHintComponent } from './shared/loading-hint/loading-hint.component';
import { MangaWorkComponent } from './features/manga/manga-work/manga-work.component';

const DARK_MODE_KEY = 'darkMode';

/** Name und Icon des Hauptansicht-Tabs je nach aktueller Seite */
const PAGES: { path: string; title: string; icon: string }[] = [
  { path: `/tag/${TOP_TAG}`, title: 'Top Galerien', icon: 'star' },
  { path: '/tag/', title: 'Tag-Galerie', icon: 'sell' },
  { path: '/import/manga', title: 'Manga-Import', icon: 'add_box' },
  { path: '/import', title: 'Import', icon: 'add_box' },
  { path: '/manga', title: 'Mangas', icon: 'menu_book' },
  { path: '/tags', title: 'Tags', icon: 'sell' },
  { path: '/search', title: 'Tag-Suche', icon: 'manage_search' },
  { path: '/artists', title: 'Künstler', icon: 'person' },
  { path: '/info', title: 'Info', icon: 'info' },
  { path: '/fullscreen', title: 'Vollbild', icon: 'image' },
  { path: '/gallery', title: 'Galerie', icon: 'photo_library' },
  { path: '/', title: 'Startseite', icon: 'home' },
];

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    MatButtonModule,
    MatIconModule,
    MatToolbarModule,
    MatSidenavModule,
    MatListModule,
    ImageViewComponent,
    GalleryGridComponent,
    TabBarComponent,
    TagGalleryComponent,
    ArtistGalleryComponent,
    SaveProgressComponent,
    TagSearchComponent,
    LoadingHintComponent,
    MangaWorkComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  darkMode = false;
  readonly topTag = TOP_TAG;

  readonly tabService = inject(TabService);
  readonly saveJob = inject(SaveJobService);
  private readonly imageViewService = inject(ImageViewService);
  private readonly galleryState = inject(GalleryStateService);
  private readonly dbLocation = inject(DbLocationService);
  private readonly router = inject(Router);

  get page(): (typeof PAGES)[number] {
    return PAGES.find((p) => this.router.url.startsWith(p.path))!;
  }

  /** Navigation über Menü oder Leiste zeigt immer die Hauptansicht */
  showMain(): void {
    this.tabService.activate(null);
  }

  ngOnInit(): void {
    this.darkMode = localStorage.getItem(DARK_MODE_KEY) === 'true';
    document.documentElement.classList.toggle('dark-mode', this.darkMode);
    // Erster Start mit leerer Datenbank oder gewählter Ordner nicht erreichbar: Speicherort wählen
    void this.dbLocation.checkAtStart();
  }

  openGalleryPicker(): void {
    this.imageViewService.triggerFilePicker();
  }

  openDbPicker(): void {
    this.imageViewService.triggerDbPicker();
  }

  /** Import: Bilder nur aus der Ansicht entfernen. Galerie: geöffneten Ordner aus der DB löschen. */
  clearImages(): void {
    if (this.isGallery) {
      this.imageViewService.triggerDbDelete();
    } else {
      this.imageViewService.clear();
    }
  }

  get canClear(): boolean {
    return this.isGallery
      ? this.galleryState.records.length > 0 && !this.saveJob.saving
      : this.imageViewService.images.length > 0;
  }

  /** Galerie: geöffneten Ordner aus einem neuen lokalen Ordner aktualisieren (nicht während
   *  gespeichert wird – sonst liefen zwei Vorgänge auf denselben Bildern) */
  get canUpdate(): boolean {
    return this.isGallery && this.galleryState.records.length > 0 && !this.saveJob.saving;
  }

  updateGallery(): void {
    this.imageViewService.triggerDbUpdate();
  }

  get galleryDeleting(): boolean {
    return this.galleryState.deleting;
  }

  toggleDarkMode(): void {
    this.darkMode = !this.darkMode;
    document.documentElement.classList.toggle('dark-mode', this.darkMode);
    localStorage.setItem(DARK_MODE_KEY, String(this.darkMode));
  }

  /** Galerie-Ansicht zum Laden eines Ordners aus der DB (mit Laden- und Löschen-Button) */
  get isGallery(): boolean {
    return this.router.url === '/gallery';
  }

  get isImport(): boolean {
    return this.router.url === '/import';
  }
}
