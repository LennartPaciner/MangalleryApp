import { Component, OnInit } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { ImageViewService } from './core/services/image-view.service';

const DARK_MODE_KEY = 'darkMode';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, MatButtonModule, MatIconModule, MatToolbarModule, MatSidenavModule, MatListModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  darkMode = false;

  constructor(
    private imageViewService: ImageViewService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.darkMode = localStorage.getItem(DARK_MODE_KEY) === 'true';
    document.documentElement.classList.toggle('dark-mode', this.darkMode);
  }

  openGalleryPicker(): void {
    this.imageViewService.triggerFilePicker();
  }

  clearImages(): void {
    this.imageViewService.images = [];
  }

  get hasImages(): boolean {
    return this.imageViewService.images.length > 0;
  }

  toggleDarkMode(): void {
    this.darkMode = !this.darkMode;
    document.documentElement.classList.toggle('dark-mode', this.darkMode);
    localStorage.setItem(DARK_MODE_KEY, String(this.darkMode));
  }

  goHome(): void {
    this.router.navigate(['/']);
  }

  goBlank(): void {
    this.router.navigate(['/blank']);
  }

  get isGallery(): boolean {
    return this.router.url === '/';
  }

  get isFullscreen(): boolean {
    return this.router.url.startsWith('/fullscreen');
  }
}
