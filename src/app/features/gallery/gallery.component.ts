import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ImageViewService } from '../../core/services/image-view.service';

@Component({
  selector: 'app-gallery',
  imports: [],
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.css',
})
export class GalleryComponent implements OnInit, AfterViewInit, OnDestroy {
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

  openFilePicker(): void {
    this.fileInputRef.nativeElement.click();
  }

  openFullscreen(src: string): void {
    this.imageViewService.navigatingToFullscreen = true;
    this.imageViewService.set(src);
    this.router.navigate(['/fullscreen']);
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.imageViewService.revokeAll();
      this.imageViewService.imageSrcs = Array.from(input.files).map((f) => URL.createObjectURL(f));
    }
    // Input zurücksetzen damit dieselbe Datei erneut gewählt werden kann
    input.value = '';
  }
}
