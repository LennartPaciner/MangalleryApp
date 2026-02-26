import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ImageViewService } from '../../core/services/image-view.service';

@Component({
  selector: 'app-image-view',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './image-view.component.html',
  styleUrl: './image-view.component.css',
})
export class ImageViewComponent implements OnInit {
  imageSrc: string | null = null;

  constructor(
    private imageViewService: ImageViewService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.imageSrc = this.imageViewService.get();
    if (!this.imageSrc) {
      this.router.navigate(['/']);
    }
  }

  close(): void {
    this.imageViewService.clear();
    this.router.navigate(['/']);
  }
}
