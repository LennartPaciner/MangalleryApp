import { Injectable, inject } from '@angular/core';
import { moveItemInArray } from '@angular/cdk/drag-drop';
import { DatabaseService, Folder, ImageRecord } from './database.service';
import { GalleryImage, ImageSequence } from './image-view.service';

let nextTabId = 1;

/** Ein Tab zeigt entweder die Galerie seines Ordners oder ein Bild daraus im Vollbild */
export type TabMode = 'gallery' | 'image';

/** Ein Ordner-Tab mit eigener Position, unabhängig von der Hauptansicht */
export class ViewerTab extends ImageSequence {
  readonly id = nextTabId++;
  readonly kind = 'folder' as const;
  mode: TabMode = 'image';
  /** Kachel, zu der die Galerie beim Zurückkehren aus dem Vollbild scrollt (-1 = oben) */
  scrollToIndex = -1;

  constructor(
    readonly folder: Folder,
    /** Datensätze für die Galerie (Vorschaubilder), `images` für das Vollbild */
    readonly records: ImageRecord[],
    images: GalleryImage[],
    index: number,
  ) {
    super();
    this.images = images;
    this.currentIndex = index;
  }

  showImage(index: number): void {
    this.currentIndex = index;
    this.mode = 'image';
  }

  /** Zurück zur Galerie, optional an die zuletzt gezeigte Kachel gescrollt */
  showGallery(scrollToCurrent: boolean): void {
    this.scrollToIndex = scrollToCurrent ? this.currentIndex : -1;
    this.mode = 'gallery';
  }
}

/** Ein Tag-Tab: zeigt die Ordner eines Tags nach Gewicht (Tag-Galerie) */
export class TagTab {
  readonly id = nextTabId++;
  readonly kind = 'tag' as const;

  /** Änderbar, damit ein Umbenennen des Tags den offenen Tab mitnimmt */
  constructor(public tag: string) {}
}

/** Ein Künstler-Tab: zeigt alle Ordner eines Künstlers nach Gewicht */
export class ArtistTab {
  readonly id = nextTabId++;
  readonly kind = 'artist' as const;

  constructor(readonly artist: string) {}
}

export type AppTab = ViewerTab | TagTab | ArtistTab;

/** Tabs wie im Browser: die Hauptansicht (Router) plus beliebig viele Ordner-, Tag- und Künstler-Tabs.
 *  Alle Tabs bleiben im DOM, damit das Umschalten sofort geht. */
@Injectable({ providedIn: 'root' })
export class TabService {
  /** Reihenfolge in der Tab-Leiste */
  tabs: AppTab[] = [];
  /** null = Hauptansicht */
  activeId: number | null = null;

  private readonly databaseService = inject(DatabaseService);
  private contentTabsFor: AppTab[] | null = null;
  private contentTabsCache: AppTab[] = [];

  get mainActive(): boolean {
    return this.activeId === null;
  }

  /** Tabs in Öffnungsreihenfolge für die Inhalte: Deren DOM bleibt beim Umsortieren der Leiste
   *  stehen, Verschieben im DOM setzte sonst die Scrollpositionen zurück */
  get contentTabs(): AppTab[] {
    if (this.contentTabsFor !== this.tabs) {
      this.contentTabsFor = this.tabs;
      this.contentTabsCache = [...this.tabs].sort((a, b) => a.id - b.id);
    }
    return this.contentTabsCache;
  }

  /** Tab per Drag & Drop an eine andere Stelle der Leiste verschieben */
  move(from: number, to: number): void {
    if (from === to) return;
    const tabs = [...this.tabs];
    moveItemInArray(tabs, from, to);
    this.tabs = tabs;
  }

  /** Bild `index` eines Ordners in einem neuen Tab öffnen – rechts angehängt, wie im Browser im Hintergrund */
  open(folder: Folder, records: ImageRecord[], index: number): ViewerTab {
    const tab = new ViewerTab(folder, records, this.databaseService.toGalleryImages(records), index);
    this.tabs = [...this.tabs, tab];
    return tab;
  }

  /** Ordner in einem neuen Tab als Galerie öffnen, mit `activate` auch dorthin wechseln.
   *  Erst hier werden seine Bilder geladen (z. B. aus den Top-Galerien, die nur Titelbilder zeigen). */
  async openFolder(folder: Folder, activate = true): Promise<void> {
    const records = await this.databaseService.getImages(folder);
    const tab = this.open(folder, records, 0);
    tab.showGallery(false);
    if (activate) this.activate(tab);
  }

  /** Tag-Galerie in einem neuen Tab öffnen, mit `activate` auch dorthin wechseln */
  openTag(tag: string, activate = true): void {
    this.add(new TagTab(tag), activate);
  }

  /** Alle Ordner eines Künstlers in einem neuen Tab öffnen, mit `activate` auch dorthin wechseln */
  openArtist(artist: string, activate = true): void {
    this.add(new ArtistTab(artist), activate);
  }

  activate(tab: AppTab | null): void {
    this.activeId = tab?.id ?? null;
  }

  /** Schließt einen Tab; war er aktiv, wird der rechte Nachbar aktiv (sonst linker, sonst Hauptansicht) */
  close(tab: AppTab): void {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    this.tabs = this.tabs.filter((t) => t !== tab);
    if (this.activeId === tab.id) {
      this.activate(this.tabs[index] ?? this.tabs[index - 1] ?? null);
    }
  }

  /** Tabs eines Ordners schließen (z. B. nach dem Löschen aus der DB) */
  closeFolder(folder: Folder): void {
    this.closeWhere(
      (t) => t.kind === 'folder' && t.folder.artist === folder.artist && t.folder.title === folder.title,
    );
  }

  /** Alle Tabs schließen (z. B. nach dem Leeren der DB) */
  closeAll(): void {
    this.closeWhere(() => true);
  }

  /** Tag-Tabs eines gelöschten Tags schließen */
  closeTag(tag: string): void {
    this.closeWhere((t) => t.kind === 'tag' && sameTag(t.tag, tag));
  }

  /** Offene Tag-Tabs nach dem Umbenennen eines Tags mitnehmen */
  renameTag(oldName: string, newName: string): void {
    for (const t of this.tabs) {
      if (t.kind === 'tag' && sameTag(t.tag, oldName)) t.tag = newName;
    }
  }

  private add(tab: AppTab, activate: boolean): void {
    this.tabs = [...this.tabs, tab];
    if (activate) this.activate(tab);
  }

  private closeWhere(predicate: (tab: AppTab) => boolean): void {
    this.tabs = this.tabs.filter((t) => !predicate(t));
    if (!this.tabs.some((t) => t.id === this.activeId)) this.activate(null);
  }
}

/** Tags vergleicht die Datenbank ohne Groß-/Kleinschreibung */
function sameTag(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
