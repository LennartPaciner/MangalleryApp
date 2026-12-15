import {
  AfterViewChecked,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  Input,
  ViewChild,
  inject,
} from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { DatabaseService, TOP_TAG } from '../../core/services/database.service';
import { AppTab, TabService } from '../../core/services/tab.service';
import { MiddleClickDirective } from '../middle-click.directive';

/** Verweildauer, bis die erste Vorschau erscheint; danach wechselt sie beim Überfahren sofort */
const PREVIEW_DELAY_MS = 400;
const PREVIEW_WIDTH = 260;
const PREVIEW_MARGIN = 8;
const MOSAIC_SIZE = 4;

interface TabPreview {
  /** null = Hauptansicht */
  tab: AppTab | null;
  left: number;
  top: number;
}

/** Tab-Leiste wie im Browser: Hauptansicht plus Ordner-, Tag- und Künstler-Tabs, mit Vorschau beim
 *  Überfahren. Die Tabs lassen sich per Drag & Drop umsortieren, die Hauptansicht bleibt vorn. */
@Component({
  selector: 'app-tab-bar',
  imports: [MatIconModule, MatMenuModule, MiddleClickDirective, CdkDropList, CdkDrag],
  templateUrl: './tab-bar.component.html',
  styleUrl: './tab-bar.component.scss',
})
export class TabBarComponent implements AfterViewChecked {
  /** Beschriftung und Icon des Hauptansicht-Tabs (je nach aktueller Seite) */
  @Input({ required: true }) mainTitle!: string;
  @Input({ required: true }) mainIcon!: string;

  readonly tabService = inject(TabService);
  private readonly databaseService = inject(DatabaseService);
  private readonly cdr = inject(ChangeDetectorRef);
  @ViewChild(MatMenuTrigger) private menuTrigger!: MatMenuTrigger;
  @ViewChild('bar') private bar?: ElementRef<HTMLElement>;

  /** Tab, auf den die Leiste zuletzt zentriert wurde (undefined = noch keiner) */
  private centeredId: number | null | undefined = undefined;

  /** Tab und Mausposition des offenen Kontextmenüs */
  contextTab: AppTab | null = null;
  menuX = 0;
  menuY = 0;

  preview: TabPreview | null = null;
  private previewTimer?: ReturnType<typeof setTimeout>;
  /** Während des Ziehens keine Vorschau */
  private dragging = false;

  label(tab: AppTab): string {
    if (tab.kind === 'tag') return this.isTop(tab.tag) ? 'Top Galerien' : tab.tag;
    if (tab.kind === 'artist') return tab.artist;
    if (tab.kind === 'manga') {
      return tab.mode === 'reader' && tab.chapterName ? `${tab.folder.title} · ${tab.chapterName}` : tab.folder.title;
    }
    return tab.mode === 'image' ? (tab.current?.name ?? '') : this.ariaLabel(tab);
  }

  icon(tab: AppTab): string {
    if (tab.kind === 'tag') return this.isTop(tab.tag) ? 'star' : 'sell';
    if (tab.kind === 'artist') return 'person';
    if (tab.kind === 'manga') return 'menu_book';
    return tab.mode === 'image' ? 'image' : 'photo_library';
  }

  /** Vorschaubild statt Icon bei Ordner-Tabs: im Vollbild das aktuelle Bild, in der Galerie
   *  das Titelbild; bei Mangas das Titelbild des Werks. Tag- und Künstler-Tabs behalten ihr Icon. */
  thumb(tab: AppTab): string | null {
    if (tab.kind === 'manga') return tab.coverHash ? this.databaseService.imageUrl(tab.coverHash, true) : null;
    if (tab.kind !== 'folder') return null;
    const record = tab.mode === 'image' ? tab.records[tab.currentIndex] : tab.records[0];
    return record ? this.databaseService.imageUrl(record.contentHash, true) : null;
  }

  /** Vollständige Bezeichnung für Screenreader */
  ariaLabel(tab: AppTab): string {
    if (tab.kind === 'tag') return `Tag-Galerie ${tab.tag}`;
    if (tab.kind === 'artist') return `Künstler ${tab.artist}`;
    if (tab.kind === 'manga') return `Manga ${tab.folder.artist} – ${tab.folder.title}`;
    return `${tab.folder.artist} – ${tab.folder.title}`;
  }

  subtitle(tab: AppTab): string {
    if (tab.kind === 'tag') return 'Tag-Galerie · Ordner nach Gewicht';
    if (tab.kind === 'artist') return 'Künstler · alle Ordner nach Gewicht';
    if (tab.kind === 'manga') {
      return tab.mode === 'reader' && tab.pageCount > 0
        ? `${tab.chapterName} · Seite ${tab.page + 1} / ${tab.pageCount}`
        : `Manga · ${tab.folder.artist}`;
    }
    if (tab.loading) return 'Wird geladen…';
    return tab.mode === 'image'
      ? `${this.ariaLabel(tab)} · ${tab.positionText}`
      : `${tab.records.length} Bilder`;
  }

  /** Vollbild: aktuelles Bild. Galerie: Mosaik der ersten Bilder (bei zu wenigen nur das erste).
   *  Tag- und Künstler-Tabs haben keine Bildvorschau. */
  previewThumbs(tab: AppTab): string[] {
    if (tab.kind === 'manga') return tab.coverHash ? [this.databaseService.imageUrl(tab.coverHash, true)] : [];
    if (tab.kind !== 'folder') return [];
    const records =
      tab.mode === 'image'
        ? [tab.records[tab.currentIndex]]
        : tab.records.length >= MOSAIC_SIZE
          ? tab.records.slice(0, MOSAIC_SIZE)
          : tab.records.slice(0, 1);
    return records.filter(Boolean).map((r) => this.databaseService.imageUrl(r.contentHash, true));
  }

  onTabEnter(event: MouseEvent, tab: AppTab | null): void {
    if (this.dragging) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const show = () => {
      this.preview = {
        tab,
        left: Math.min(rect.left, window.innerWidth - PREVIEW_WIDTH - PREVIEW_MARGIN),
        top: rect.bottom + 4,
      };
    };
    clearTimeout(this.previewTimer);
    if (this.preview) {
      show();
    } else {
      this.previewTimer = setTimeout(show, PREVIEW_DELAY_MS);
    }
  }

  private isTop(tag: string): boolean {
    return tag.toLowerCase() === TOP_TAG;
  }

  /** Wechselt der aktive Tab (Klick, Tastatur, neu geöffnet oder geschlossen), rückt die Leiste
   *  ihn in die Mitte – so bleiben die Nachbarn auf beiden Seiten sichtbar */
  ngAfterViewChecked(): void {
    const id = this.tabService.activeId;
    if (id === this.centeredId) return;
    this.centeredId = id;
    this.centerActive();
  }

  /** Klick auf einen Tab; ist er schon aktiv, wird die Leiste trotzdem auf ihn zentriert */
  select(tab: AppTab | null): void {
    if ((tab?.id ?? null) === this.tabService.activeId) this.centerActive();
    else this.tabService.activate(tab);
  }

  private centerActive(): void {
    const bar = this.bar?.nativeElement;
    const active = bar?.querySelector<HTMLElement>('.tab.active');
    if (!bar || !active) return;
    const offset = active.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    const left = bar.scrollLeft + offset - (bar.clientWidth - active.offsetWidth) / 2;
    bar.scrollTo({ left, behavior: 'smooth' });
  }

  /** Beim Verlassen der Leiste oder bei einem Klick verschwindet die Vorschau */
  hidePreview(): void {
    clearTimeout(this.previewTimer);
    this.preview = null;
  }

  onDragStarted(): void {
    this.dragging = true;
    this.hidePreview();
  }

  onDrop(event: CdkDragDrop<AppTab[]>): void {
    this.dragging = false;
    this.tabService.move(event.previousIndex, event.currentIndex);
  }

  closeTab(event: MouseEvent, tab: AppTab): void {
    event.stopPropagation();
    this.tabService.close(tab);
  }

  /** Rechtsklick auf einen Tab: Kontextmenü an der Mausposition, ohne den Tab zu aktivieren */
  openContextMenu(event: MouseEvent, tab: AppTab): void {
    event.preventDefault();
    this.hidePreview();
    this.contextTab = tab;
    this.menuX = event.clientX;
    this.menuY = event.clientY;
    this.cdr.detectChanges(); // Anker erst verschieben, dann öffnen
    this.menuTrigger.openMenu();
  }

  /** Rechtsklick neben das offene Menü schließt es nur, statt das native Menü zu öffnen */
  @HostListener('document:contextmenu', ['$event'])
  onDocumentContextMenu(event: MouseEvent): void {
    if (event.defaultPrevented || !this.menuTrigger?.menuOpen) return;
    event.preventDefault();
    this.menuTrigger.closeMenu();
  }
}
