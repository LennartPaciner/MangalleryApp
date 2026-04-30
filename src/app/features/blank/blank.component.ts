import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ImageViewService } from '../../core/services/image-view.service';

@Component({
  selector: 'app-blank',
  imports: [],
  templateUrl: './blank.component.html',
  styleUrl: './blank.component.css',
})
export class BlankComponent implements OnInit, AfterViewInit, OnDestroy {
  private sub!: Subscription;

  constructor(
    private imageViewService: ImageViewService,
    private router: Router,
    private el: ElementRef<HTMLElement>,
  ) {}

  ngOnInit(): void {
    if (!this.imageViewService.navigatingToFullscreen) {
      this.imageViewService.images = [];
    }
    this.imageViewService.navigatingToFullscreen = false;
    this.sub = this.imageViewService.openFilePicker$.subscribe(() => {
      this.imageViewService.pickAndLoadFolder();
    });
  }

  ngAfterViewInit(): void {
    const idx = this.imageViewService.scrollToIndex;
    if (idx > 0) {
      setTimeout(() => {
        const tiles = this.el.nativeElement.querySelectorAll<HTMLElement>('.image-tile');
        tiles[idx]?.scrollIntoView({ behavior: 'instant', block: 'center' });
        this.imageViewService.scrollToIndex = -1;
      });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get imageSrcs(): string[] {
    return this.imageViewService.images.map((i) => i.src);
  }

  openFullscreen(src: string): void {
    this.imageViewService.navigatingToFullscreen = true;
    this.imageViewService.selectBySrc(src);
    this.router.navigate(['/fullscreen']);
  }
}
