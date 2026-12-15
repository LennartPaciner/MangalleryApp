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
  /** Bilder des Ordners werden noch geladen (Tab ist schon da und zeigt einen Ladehinweis) */
  loading = false;

  constructor(
    readonly folder: Folder,
    /** Datensätze für die Galerie (Vorschaubilder), `images` für das Vollbild */
    public records: ImageRecord[],
    images: GalleryImage[],
    index: number,
  ) {
    super();
    this.images = images;
    this.currentIndex = index;
  }

  /** Nachgeladene Bilder übernehmen */
  setRecords(records: ImageRecord[], images: GalleryImage[]): void {
    this.records = records;
    this.images = images;
    this.loading = false;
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

/** Ein Manga-Tab zeigt das Werk (Kapitelliste) oder liest ein Kapitel */
export type MangaMode = 'work' | 'reader';

/** Ein Manga-Tab: Werk-Ansicht und Leseansicht teilen sich den Tab, wie Galerie und Vollbild */
export class MangaTab {
  readonly id = nextTabId++;
  readonly kind = 'manga' as const;
  mode: MangaMode = 'work';
  /** Titelbild für die Tab-Leiste (setzt die Werk-Ansicht nach dem Laden) */
  coverHash: string | null = null;
  /** Gelesenes Kapitel mit Seite (ab 0) und Seitenzahl; die Leseansicht startet hier, die
   *  Tab-Leiste zeigt es an */
  chapterId: number | null = null;
  chapterName = '';
  page = 0;
  pageCount = 0;
  /** Für ein Kapitel geöffnet: „Zurück“ schließt den Tab, statt zur Kapitelübersicht zu wechseln */
  openedForChapter = false;

  constructor(readonly folder: Folder) {}
}

/** Kapitel, mit dem ein Manga-Tab direkt in der Leseansicht startet */
export interface ChapterStart {
  chapterId: number;
  chapterName: string;
  page: number;
  pageCount: number;
}

export type AppTab = ViewerTab | TagTab | ArtistTab | MangaTab;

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
  /** Zuletzt im Hintergrund geöffneter Tab und von wo aus: weitere Tabs vom selben Tab aus kommen
   *  dahinter, damit sie in Öffnungsreihenfolge stehen. Gilt bis zum nächsten Tab-Wechsel. */
  private lastOpened: { from: number | null; tab: AppTab } | null = null;
  /** Von wo aus jeder Tab geöffnet wurde (Tab-ID, null = Hauptansicht) */
  private readonly openers = new Map<number, number | null>();
  /** Aktiver Tab, zu dem direkt von seinem öffnenden Tab gewechselt wurde (beim Öffnen oder
   *  danach per Klick): Wird er geschlossen, ohne dass zwischendurch der Tab gewechselt wurde,
   *  geht es wie im Browser dorthin zurück */
  private returnTo: { tabId: number; to: number | null } | null = null;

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
    this.lastOpened = null;
  }

  /** Tab ganz nach links (direkt hinter die Hauptansicht) verschieben; der aktive Tab bleibt */
  moveToStart(tab: AppTab): void {
    const index = this.tabs.indexOf(tab);
    if (index >= 0) this.move(index, 0);
  }

  /** Tab ganz nach rechts verschieben; der aktive Tab bleibt */
  moveToEnd(tab: AppTab): void {
    const index = this.tabs.indexOf(tab);
    if (index >= 0) this.move(index, this.tabs.length - 1);
  }

  /** Bild `index` eines Ordners in einem neuen Tab öffnen – rechts vom aktiven Tab, wie im Browser im Hintergrund */
  open(folder: Folder, records: ImageRecord[], index: number): ViewerTab {
    const tab = new ViewerTab(folder, records, this.databaseService.toGalleryImages(records), index);
    this.insert(tab);
    return tab;
  }

  /** Ordner in einem neuen Tab als Galerie öffnen, mit `activate` auch dorthin wechseln.
   *  Erst hier werden seine Bilder geladen (z. B. aus den Top-Galerien, die nur Titelbilder zeigen);
   *  der Tab erscheint sofort und zeigt bis dahin einen Ladehinweis. */
  async openFolder(folder: Folder, activate = true): Promise<void> {
    const tab = this.open(folder, [], 0);
    tab.showGallery(false);
    tab.loading = true;
    if (activate) this.activate(tab);
    try {
      const records = await this.databaseService.getImages(folder);
      tab.setRecords(records, this.databaseService.toGalleryImages(records));
    } catch (err) {
      this.close(tab);
      throw err;
    }
  }

  /** Tag-Galerie in einem neuen Tab öffnen, mit `activate` auch dorthin wechseln */
  openTag(tag: string, activate = true): void {
    this.add(new TagTab(tag), activate);
  }

  /** Alle Ordner eines Künstlers in einem neuen Tab öffnen, mit `activate` auch dorthin wechseln */
  openArtist(artist: string, activate = true): void {
    this.add(new ArtistTab(artist), activate);
  }

  /** Manga-Werk in einem neuen Tab öffnen, mit `activate` auch dorthin wechseln. Ohne `start`
   *  zeigt der Tab die Kapitelliste, mit `start` liest er gleich dieses Kapitel. */
  openManga(folder: Folder, activate = true, start?: ChapterStart): void {
    const tab = new MangaTab({ artist: folder.artist, title: folder.title });
    if (start) {
      Object.assign(tab, start);
      tab.mode = 'reader';
      tab.openedForChapter = true;
    }
    this.add(tab, activate);
  }

  activate(tab: AppTab | null): void {
    const from = this.activeId;
    const to = tab?.id ?? null;
    if (to === from) return;
    this.activeId = to;
    this.lastOpened = null;
    const directFromOpener = to !== null && this.openers.has(to) && this.openers.get(to) === from;
    this.returnTo = directFromOpener ? { tabId: to, to: from } : null;
  }

  /** Schließt einen Tab. War er aktiv und wurde direkt von seinem öffnenden Tab aus aufgerufen
   *  (gleich beim Öffnen oder später per Klick), geht es wie im Browser dorthin zurück; sonst wird
   *  der rechte Nachbar aktiv (sonst linker, sonst Hauptansicht). */
  close(tab: AppTab): void {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    const returnTo = this.returnTo?.tabId === tab.id ? this.returnTo.to : undefined;
    this.tabs = this.tabs.filter((t) => t !== tab);
    this.openers.delete(tab.id);
    if (this.activeId !== tab.id) return;

    if (returnTo === null) {
      this.activate(null);
      return;
    }
    const opener = returnTo === undefined ? undefined : this.tabs.find((t) => t.id === returnTo);
    this.activate(opener ?? this.tabs[index] ?? this.tabs[index - 1] ?? null);
  }

  /** Tabs eines Ordners oder Manga-Werks schließen (z. B. nach dem Löschen aus der DB) */
  closeFolder(folder: Folder): void {
    this.closeWhere(
      (t) =>
        (t.kind === 'folder' || t.kind === 'manga') &&
        t.folder.artist === folder.artist &&
        t.folder.title === folder.title,
    );
  }

  /** Nach dem Löschen eines Kapitels: Tabs, die nur dafür geöffnet wurden, schließen; Werk-Tabs,
   *  die es gerade lesen, zurück zur Kapitelübersicht */
  closeChapter(chapterId: number): void {
    this.closeWhere((t) => t.kind === 'manga' && t.openedForChapter && t.chapterId === chapterId);
    for (const t of this.tabs) {
      if (t.kind === 'manga' && t.mode === 'reader' && t.chapterId === chapterId) t.mode = 'work';
    }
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
    this.insert(tab);
    if (activate) this.activate(tab);
  }

  /** Neuen Tab rechts vom aktiven einfügen (bei der Hauptansicht ganz vorn); wurden von dort schon
   *  Tabs im Hintergrund geöffnet, hinter den zuletzt geöffneten. Der aktive gilt als öffnender Tab. */
  private insert(tab: AppTab): void {
    const from = this.activeId;
    this.openers.set(tab.id, from);
    let index = from === null ? 0 : this.tabs.findIndex((t) => t.id === from) + 1;
    if (this.lastOpened?.from === from) {
      const last = this.tabs.indexOf(this.lastOpened.tab);
      if (last >= 0) index = last + 1;
    }
    this.tabs = [...this.tabs.slice(0, index), tab, ...this.tabs.slice(index)];
    this.lastOpened = { from, tab };
  }

  private closeWhere(predicate: (tab: AppTab) => boolean): void {
    for (const t of this.tabs) if (predicate(t)) this.openers.delete(t.id);
    this.tabs = this.tabs.filter((t) => !predicate(t));
    if (!this.tabs.some((t) => t.id === this.activeId)) this.activate(null);
  }
}

/** Tags vergleicht die Datenbank ohne Groß-/Kleinschreibung */
function sameTag(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
