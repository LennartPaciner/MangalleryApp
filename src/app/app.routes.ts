import { Routes } from '@angular/router';
import { GalleryComponent } from './features/gallery/gallery.component';
import { ImageViewComponent } from './features/image-view/image-view.component';
import { BlankComponent } from './features/blank/blank.component';

export const routes: Routes = [
  { path: '', component: GalleryComponent },
  { path: 'fullscreen', component: ImageViewComponent },
  { path: 'blank', component: BlankComponent },
];
