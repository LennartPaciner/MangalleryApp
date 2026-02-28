import { Component, ElementRef, Inject, OnInit, ViewChild } from '@angular/core';
import { DOCUMENT } from '@angular/common';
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
  @ViewChild('scrollContainer') scrollContainerRef!: ElementRef<HTMLElement>;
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

  onImageClick(event: MouseEvent): void {
    const el = event.currentTarget as HTMLElement;
    const clickX = event.clientX - el.getBoundingClientRect().left;
    const half = el.offsetWidth / 2;
    const srcs = this.imageViewService.imageSrcs;
    const idx = this.imageViewService.currentIndex;
    if (clickX >= half) {
      if (idx < srcs.length - 1) {
        this.imageViewService.set(srcs[idx + 1]);
        this.imageSrc = srcs[idx + 1];
        this.scrollContainerRef.nativeElement.scrollTop = 0;
      }
    } else {
      if (idx > 0) {
        this.imageViewService.set(srcs[idx - 1]);
        this.imageSrc = srcs[idx - 1];
        this.scrollContainerRef.nativeElement.scrollTop = 0;
      }
    }
  }

  close(): void {
    this.imageViewService.clear();
    this.router.navigate(['/']);
  }
}
