import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { DatabaseService, ImageRecord } from '../../core/services/database.service';
import { ImageViewService } from '../../core/services/image-view.service';

@Component({
  selector: 'app-gallery',
  imports: [],
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.css',
})
export class GalleryComponent implements OnInit {
  records: ImageRecord[] = [];
  dataUrls = new Map<number, string>();
  loading = false;

  constructor(
    private databaseService: DatabaseService,
    private imageViewService: ImageViewService,
    private router: Router,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.loadFromDb();
  }

  async loadFromDb(): Promise<void> {
    this.loading = true;
    try {
      this.records = await this.databaseService.getImages();
      for (const record of this.records) {
        const base64 = await this.databaseService.getImageData(record.id);
        this.dataUrls.set(record.id, `data:image/webp;base64,${base64}`);
        this.cdr.detectChanges();
      }
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  getDataUrl(id: number): string {
    return this.dataUrls.get(id) ?? '';
  }

  openFullscreen(record: ImageRecord): void {
    this.imageViewService.images = this.records
      .filter((r) => this.dataUrls.has(r.id))
      .map((r) => ({ src: this.dataUrls.get(r.id)!, name: r.file_name }));
    this.imageViewService.navigatingToFullscreen = true;
    this.imageViewService.selectBySrc(this.dataUrls.get(record.id)!);
    this.router.navigate(['/fullscreen']);
  }
}
