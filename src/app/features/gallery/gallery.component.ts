import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { DatabaseService, ImageRecord } from '../../core/services/database.service';
import { ImageViewService } from '../../core/services/image-view.service';
import { GalleryStateService } from '../../core/services/gallery-state.service';
import { ArtistSelectDialogComponent, ArtistDialogData } from './artist-select-dialog/artist-select-dialog.component';

/** Ansicht zum Auslesen persistenter Bilder aus der lokalen Datenbank. */
@Component({
  selector: 'app-gallery',
  imports: [],
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.scss',
})
export class GalleryComponent implements OnInit, AfterViewInit, OnDestroy {
  loading = false;

  private readonly databaseService = inject(DatabaseService);
  private readonly imageViewService = inject(ImageViewService);
  private readonly state = inject(GalleryStateService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly dialog = inject(MatDialog);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  private sub!: Subscription;

  get records(): ImageRecord[] {
    return this.state.records;
  }

  get dataUrls(): Map<number, string> {
    return this.state.dataUrls;
  }

  get selectedArtist(): string {
    return this.state.selectedArtist;
  }

  ngOnInit(): void {
    this.sub = this.imageViewService.openDbPicker$.subscribe(() => {
      this.openArtistDialog();
    });
  }

  ngAfterViewInit(): void {
    // Nach Rückkehr aus dem Vollbild zur zuletzt betrachteten Kachel scrollen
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

  /** Dialog öffnen, Künstler auswählen und dessen Bilder aus der DB laden */
  async openArtistDialog(): Promise<void> {
    const artists = await this.databaseService.getArtists();
    const dialogRef = this.dialog.open<ArtistSelectDialogComponent, ArtistDialogData, string>(
      ArtistSelectDialogComponent,
      { data: { artists } },
    );
    const artist = await firstValueFrom(dialogRef.afterClosed());
    if (!artist) return;
    await this.loadFromDb(artist);
  }

  async loadFromDb(artist: string): Promise<void> {
    this.loading = true;
    this.state.selectedArtist = artist;
    this.state.records = [];
    this.state.dataUrls.clear();
    this.cdr.detectChanges();
    try {
      this.state.records = await this.databaseService.getImages(artist);
      for (const record of this.state.records) {
        const base64 = await this.databaseService.getImageData(record.id);
        this.state.dataUrls.set(record.id, `data:image/webp;base64,${base64}`);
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
    this.imageViewService.source = 'db';
    this.imageViewService.selectBySrc(this.dataUrls.get(record.id)!);
    this.router.navigate(['/fullscreen']);
  }
}
