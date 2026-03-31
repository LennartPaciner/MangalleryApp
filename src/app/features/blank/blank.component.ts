import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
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
  @ViewChild('fileInput') fileInputRef!: ElementRef<HTMLInputElement>;

  private sub!: Subscription;

  constructor(
    private imageViewService: ImageViewService,
    private router: Router,
    private el: ElementRef<HTMLElement>,
  ) {}

  ngOnInit(): void {
    if (!this.imageViewService.navigatingToFullscreen) {
      this.imageViewService.imageSrcs = [];
    }
    this.imageViewService.navigatingToFullscreen = false;
    this.sub = this.imageViewService.openFilePicker$.subscribe(() => {
      this.fileInputRef?.nativeElement.click();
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
    return this.imageViewService.imageSrcs;
  }

  openFullscreen(src: string): void {
    this.imageViewService.navigatingToFullscreen = true;
    this.imageViewService.set(src);
    this.router.navigate(['/fullscreen']);
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      const imageTypes = ['image/webp', 'image/jpeg', 'image/png'];
      const files = Array.from(input.files).filter((f) =>
        imageTypes.includes(f.type)
      );
      this.imageViewService.revokeAll();
      this.imageViewService.imageSrcs = files.map((f) => URL.createObjectURL(f));
    }
    input.value = '';
  }
}
