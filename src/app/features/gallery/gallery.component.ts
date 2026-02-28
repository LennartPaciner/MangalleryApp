import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ImageViewService } from '../../core/services/image-view.service';

@Component({
  selector: 'app-gallery',
  imports: [],
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.css',
})
export class GalleryComponent implements OnInit, OnDestroy {
  @ViewChild('fileInput') fileInputRef!: ElementRef<HTMLInputElement>;

  private sub!: Subscription;

  constructor(
    private imageViewService: ImageViewService,
    private router: Router,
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
      this.imageViewService.imageSrcs = [];
      const files = Array.from(input.files);
      files.forEach((file) => {
        const reader = new FileReader();
        reader.onload = () => {
          this.imageViewService.imageSrcs.push(reader.result as string);
        };
        reader.readAsDataURL(file);
      });
    }
    // Input zurücksetzen damit dieselbe Datei erneut gewählt werden kann
    input.value = '';
  }
}
