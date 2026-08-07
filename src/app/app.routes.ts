import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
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
  { path: '**', redirectTo: '' },
];
