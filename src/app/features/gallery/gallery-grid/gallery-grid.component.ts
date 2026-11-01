import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Injector,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  ViewChild,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { DatabaseService, Folder, ImageRecord, NamedTag, TOP_TAG } from '../../../core/services/database.service';
import { TabService } from '../../../core/services/tab.service';
import type { FolderTagsDialogComponent, FolderTagsDialogData } from '../folder-tags-dialog/folder-tags-dialog.component';
import { scrollToTile } from '../../../core/utils/scroll.utils';
import { MiddleClickDirective } from '../../../shared/middle-click.directive';

/** Anzeigedauer der Bestätigung nach dem Speichern von Tags */
const SNACKBAR_DURATION_MS = 4000;

/** Titelbild und Vorschau-Raster eines Ordners – in der Galerie-Ansicht und in Tabs.
 *  Klick öffnet das Bild, Mittelklick oder Kontextmenü öffnen es in einem neuen Tab.
 *  Neben dem Titelbild stehen Tags und Künstler; ein Klick öffnet deren Galerie in einem neuen Tab. */
@Component({
  selector: 'app-gallery-grid',
  imports: [MatChipsModule, MatMenuModule, MatIconModule, MiddleClickDirective],
  templateUrl: './gallery-grid.component.html',
  styleUrl: './gallery-grid.component.scss',
  host: { class: 'image-view-page' },
})
export class GalleryGridComponent implements OnChanges, AfterViewInit {
  @Input({ required: true }) folder!: Folder;
  @Input({ required: true }) records!: ImageRecord[];
  /** Kachel, zu der beim Anzeigen gescrollt wird (-1 = oben) */
  @Input() scrollToIndex = -1;

  @Output() readonly openImage = new EventEmitter<number>();
  @Output() readonly openInTab = new EventEmitter<number>();

  @ViewChild(MatMenuTrigger) private menuTrigger!: MatMenuTrigger;

  /** Bild und Mausposition des offenen Kontextmenüs */
  contextIndex = -1;
  menuX = 0;
  menuY = 0;
  /** Tags des Ordners, höchstes Gewicht zuerst */
  tags: NamedTag[] = [];
  /** Anzahl der Ordner des Künstlers (null = noch nicht geladen) */
  artistFolders: number | null = null;
  tagsLoaded = false;

  readonly tabService = inject(TabService);
  private readonly databaseService = inject(DatabaseService);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);

  constructor() {
    // Tags oder Gewichte wurden anderswo geändert (z. B. über „Tags bearbeiten“)
    this.databaseService.tagsChanged$.pipe(takeUntilDestroyed()).subscribe(() => this.loadMeta());
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['folder']) {
      this.tags = [];
      this.artistFolders = null;
      this.tagsLoaded = false;
      this.loadMeta();
    }
  }

  ngAfterViewInit(): void {
    scrollToTile(this.el.nativeElement, this.scrollToIndex);
  }

  /** Tags und Ordneranzahlen neben dem Titelbild (neu laden, wenn sich Tags ändern) */
  async loadMeta(): Promise<void> {
    const folder = this.folder;
    const meta = await this.databaseService.getFolderMeta(folder);
    if (folder !== this.folder) return; // inzwischen anderer Ordner
    this.tags = meta.tags;
    this.artistFolders = meta.artistFolders;
    this.tagsLoaded = true;
  }

  isTop(tag: string): boolean {
    return tag.toLowerCase() === TOP_TAG;
  }

  thumbUrl(record: ImageRecord): string {
    return this.databaseService.imageUrl(record.contentHash, true);
  }

  /** Rechtsklick: eigenes Kontextmenü an der Mausposition (das native lässt sich nicht gestalten) */
  openContextMenu(event: MouseEvent, index: number): void {
    event.preventDefault();
    this.contextIndex = index;
    this.menuX = event.clientX;
    this.menuY = event.clientY;
    this.cdr.detectChanges(); // Anker erst verschieben, dann öffnen
    this.menuTrigger.openMenu();
  }

  /** Tags des Ordners bearbeiten (vorhandene Tags hinzufügen oder entfernen, Gewicht 1–10), danach kurze
   *  Bestätigung. Dialog, Dialog-Dienst und Snackbar werden erst bei Bedarf geladen: diese
   *  Komponente gehört wegen der Tabs zum Startpaket, das sonst über sein Budget wächst. */
  async editTags(): Promise<void> {
    const folder = this.folder;
    const [{ MatDialog }, { MatSnackBar }, dialogModule, allTags, assigned] = await Promise.all([
      import('@angular/material/dialog'),
      import('@angular/material/snack-bar'),
      import('../folder-tags-dialog/folder-tags-dialog.component'),
      this.databaseService.getTags(),
      this.databaseService.getFolderTags(folder),
    ]);
    // Der Dialog speichert selbst und zeigt Fehler (z. B. Grenze des Top-Tags) direkt an
    const dialogRef = this.injector.get(MatDialog).open<FolderTagsDialogComponent, FolderTagsDialogData, string[]>(
      dialogModule.FolderTagsDialogComponent,
      {
        data: { folder, allTags, assigned },
        width: '600px',
        panelClass: 'wide-dialog',
      },
    );
    const saved = await firstValueFrom(dialogRef.afterClosed());
    if (!saved) return; // abgebrochen

    const message = saved.length > 0
      ? `Tags von „${folder.title}“ gespeichert: ${saved.join(', ')}`
      : `Alle Tags von „${folder.title}“ entfernt`;
    this.injector.get(MatSnackBar).open(message, 'OK', { duration: SNACKBAR_DURATION_MS });
  }

  /** Rechtsklick bei offenem Menü (landet auf dessen Hintergrund): schließen statt Browser-Menü.
   *  Der Rechtsklick auf ein Bild, der das Menü gerade geöffnet hat, ist bereits behandelt. */
  @HostListener('document:contextmenu', ['$event'])
  onDocumentContextMenu(event: MouseEvent): void {
    if (event.defaultPrevented || !this.menuTrigger?.menuOpen) return;
    event.preventDefault();
    this.menuTrigger.closeMenu();
  }
}
