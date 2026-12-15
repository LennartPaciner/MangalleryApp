import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    // Startseite: zufällige getaggte Ordner
    path: '',
    loadComponent: () =>
      import('./features/home/home.component').then((m) => m.HomeComponent),
  },
  {
    // Einzelnen Ordner aus der DB laden, ansehen und löschen
    path: 'gallery',
    loadComponent: () =>
      import('./features/gallery/gallery.component').then((m) => m.GalleryComponent),
  },
  {
    path: 'fullscreen',
    loadComponent: () =>
      import('./features/image-view/image-view.component').then((m) => m.ImageViewComponent),
  },
  {
    path: 'import',
    loadComponent: () =>
      import('./features/import/import.component').then((m) => m.ImportComponent),
  },
  {
    // Manga-Werk (Ordner mit Kapitel-Ordnern) einlesen und speichern
    path: 'import/manga',
    loadComponent: () =>
      import('./features/manga/manga-import/manga-import.component').then((m) => m.MangaImportComponent),
  },
  {
    // Übersicht aller Manga-Werke; ?tag=… filtert nach Tag
    path: 'manga',
    loadComponent: () =>
      import('./features/manga/manga-list/manga-list.component').then((m) => m.MangaListComponent),
  },
  {
    // Ordner eines Tags nach Gewicht; „Top Galerien“ ist /tag/top1000
    path: 'tag/:name',
    loadComponent: () =>
      import('./features/tag-gallery/tag-gallery.component').then((m) => m.TagGalleryComponent),
  },
  {
    // Tag-Suche aus der oberen Leiste: /search?tag=a&tag=b
    path: 'search',
    loadComponent: () =>
      import('./features/search/search.component').then((m) => m.SearchComponent),
  },
  {
    path: 'tags',
    loadComponent: () =>
      import('./features/tags/tags.component').then((m) => m.TagsComponent),
  },
  {
    path: 'artists',
    loadComponent: () =>
      import('./features/artists/artists.component').then((m) => m.ArtistsComponent),
  },
  {
    path: 'info',
    loadComponent: () =>
      import('./features/info/info.component').then((m) => m.InfoComponent),
  },
  { path: '**', redirectTo: '' },
];
