import { ChangeDetectorRef, Component, HostListener, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { debounceTime, merge } from 'rxjs';
import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import {
  DatabaseService,
  MAX_TAG_WEIGHT,
  MIN_TAG_WEIGHT,
  MangaSummary,
} from '../../../core/services/database.service';
import { TabService } from '../../../core/services/tab.service';
import { compareFileNames } from '../../../core/utils/image-file.utils';
import { LoadingHintComponent } from '../../../shared/loading-hint/loading-hint.component';
import { MiddleClickDirective } from '../../../shared/middle-click.directive';
import { TileSizeToggleComponent } from '../../../shared/tile-size-toggle/tile-size-toggle.component';

type MangaSort = 'weight' | 'recent' | 'added' | 'title' | 'artist';

const SORT_KEY = 'mangaSort';
const SORTS: { value: MangaSort; label: string }[] = [
  { value: 'weight', label: 'Gewicht' },
  { value: 'recent', label: 'Zuletzt gelesen' },
  { value: 'added', label: 'Neu hinzugefügt' },
  { value: 'title', label: 'Titel A–Z' },
  { value: 'artist', label: 'Künstler A–Z' },
];

/** Neu laden, wenn sich Lesestand oder Tags ändern – gesammelt, da beim Lesen jede Seite zählt */
const RELOAD_DEBOUNCE_MS = 500;

/** Tag mit Anzahl der Werke, die ihn haben */
interface TagCount {
  name: string;
  count: number;
}

/** Übersicht aller Manga-Werke als Titelbilder mit Lesestand. Filter nach Tags (alle gewählten
 *  müssen passen) und Suchtext, Sortierung wird gemerkt. Ein Klick öffnet das Werk im neuen Tab.
 *  Jedes Werk hat ein Gewicht 1–10 (Rechtsklick); nach Gewicht sortiert lassen sich Werke per
 *  Drag & Drop umsortieren und übernehmen dabei das Gewicht ihres neuen Nachbarn. */
@Component({
  selector: 'app-manga-list',
  imports: [
    FormsModule,
    RouterLink,
    CdkDropList,
    CdkDrag,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatSelectModule,
    LoadingHintComponent,
    MiddleClickDirective,
    TileSizeToggleComponent,
  ],
  templateUrl: './manga-list.component.html',
  styleUrl: './manga-list.component.scss',
})
export class MangaListComponent implements OnInit {
  readonly sorts = SORTS;
  works: MangaSummary[] = [];
  loaded = false;
  search = '';
  sort: MangaSort = loadSort();
  /** Platz je Werk, beim Berechnen von `shown` aufgefrischt */
  private ranks = new Map<MangaSummary, number>();
  /** Gewählte Tags (klein geschrieben) */
  selectedTags = new Set<string>();
  /** Fehler beim Speichern von Gewicht oder Verschiebung */
  moveError = '';
  /** Werk und Mausposition des offenen Kontextmenüs */
  menuWork: MangaSummary | null = null;
  menuX = 0;
  menuY = 0;
  /** Auswahl im Kontextmenü, höchstes zuerst */
  readonly weights = Array.from({ length: MAX_TAG_WEIGHT - MIN_TAG_WEIGHT + 1 }, (_, i) => MAX_TAG_WEIGHT - i);
  /** Nach einem Ziehen löst das Loslassen sonst noch einen Klick (Öffnen) aus */
  private suppressClick = false;

  @ViewChild(MatMenuTrigger) private menuTrigger!: MatMenuTrigger;

  private readonly databaseService = inject(DatabaseService);
  private readonly tabService = inject(TabService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    merge(this.databaseService.tagsChanged$, this.databaseService.readingChanged$)
      .pipe(debounceTime(RELOAD_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe(() => this.load());
    // „Tag in der Werk-Ansicht angeklickt“ kommt als ?tag=…
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        const tag = params.get('tag');
        if (tag) this.selectedTags = new Set([tag.toLowerCase()]);
      });
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  async load(): Promise<void> {
    this.works = await this.databaseService.getMangaWorks();
    this.loaded = true;
  }

  /** Tags aller Werke mit Anzahl, häufigste zuerst */
  get tags(): TagCount[] {
    const counts = new Map<string, TagCount>();
    for (const work of this.works) {
      for (const tag of work.tags) {
        const entry = counts.get(tag.toLowerCase()) ?? { name: tag, count: 0 };
        entry.count++;
        counts.set(tag.toLowerCase(), entry);
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || compareFileNames(a.name, b.name));
  }

  /** Werke, die zu Suche und gewählten Tags passen, in der gewählten Reihenfolge.
   *  Merkt sich nebenbei den Platz jedes Werks (siehe `rank`). */
  get shown(): MangaSummary[] {
    const withTags = this.works
      .filter((w) => {
        const tags = new Set(w.tags.map((t) => t.toLowerCase()));
        return [...this.selectedTags].every((t) => tags.has(t));
      })
      .sort(comparator(this.sort));
    this.ranks = new Map(withTags.map((w, i) => [w, i + 1]));
    const q = this.search.trim().toLowerCase();
    return q ? withTags.filter((w) => `${w.artist} ${w.title}`.toLowerCase().includes(q)) : withTags;
  }

  /** Platz in der gewählten Sortierung – bei Tag-Filter innerhalb dieser Tags (wie in der
   *  Tag-Galerie). Die Textsuche ändert ihn nicht, sie blendet nur aus. */
  rank(work: MangaSummary): number {
    return this.ranks.get(work) ?? 0;
  }

  rankHint(work: MangaSummary): string {
    const sortLabel = this.sorts.find((s) => s.value === this.sort)?.label ?? '';
    const tags = [...this.selectedTags].map((t) => `„${t}“`);
    const tagPart = tags.length > 0 ? ` mit ${tags.length === 1 ? 'Tag' : 'Tags'} ${tags.join(' + ')}` : '';
    return `Platz ${this.rank(work)}${tagPart} – Sortierung: ${sortLabel} · Gewicht ${work.weight} (Rechtsklick zum Ändern)`;
  }

  get filtered(): boolean {
    return this.search.trim().length > 0 || this.selectedTags.size > 0;
  }

  isSelected(tag: TagCount): boolean {
    return this.selectedTags.has(tag.name.toLowerCase());
  }

  toggleTag(tag: TagCount): void {
    const key = tag.name.toLowerCase();
    const selected = new Set(this.selectedTags);
    if (!selected.delete(key)) selected.add(key);
    this.selectedTags = selected;
  }

  clearFilter(): void {
    this.search = '';
    this.selectedTags = new Set();
    // ?tag=… entfernen, sonst greift der Filter beim nächsten Öffnen wieder
    void this.router.navigate([], { queryParams: {} });
  }

  setSort(sort: MangaSort): void {
    this.sort = sort;
    try {
      localStorage.setItem(SORT_KEY, sort);
    } catch {
      // ohne Speicher gilt die Wahl nur bis zum Neustart
    }
  }

  coverUrl(work: MangaSummary): string | null {
    return work.coverHash ? this.databaseService.imageUrl(work.coverHash, true) : null;
  }

  /** Anteil gelesener Kapitel in Prozent */
  progress(work: MangaSummary): number {
    return work.chapterCount > 0 ? (work.finishedCount / work.chapterCount) * 100 : 0;
  }

  /** Linksklick: im neuen Tab öffnen (nicht direkt nach einem Ziehen) */
  open(work: MangaSummary): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.tabService.openManga(work);
  }

  onDragStarted(): void {
    this.suppressClick = true;
  }

  /** Neue Interaktion: Klicksperre nach einem Ziehen aufheben */
  onMouseDown(): void {
    this.suppressClick = false;
  }

  /** Umsortieren per Drag & Drop nur nach Gewicht – sonst stehen die Nachbarn nach Titel o. Ä. */
  get canDrag(): boolean {
    return this.sort === 'weight';
  }

  /** Werk an neuer Stelle ablegen (wie Ordner in der Tag-Galerie): nach links gezogen übernimmt es
   *  das Gewicht des neuen rechten Nachbarn, nach rechts gezogen das des linken – so bleibt die
   *  Liste nach Gewicht sortiert. Die Anzeige wird sofort aktualisiert, bei einem Fehler neu geladen. */
  async onDrop(event: CdkDragDrop<MangaSummary[]>): Promise<void> {
    const from = event.previousIndex;
    const to = event.currentIndex;
    if (from === to) return;

    const shown = [...this.shown];
    const [moved] = shown.splice(from, 1);
    shown.splice(to, 0, moved);
    const left = shown[to - 1];
    const right = shown[to + 1];
    const weight = (to < from ? right?.weight : left?.weight) ?? moved.weight;
    // Innerhalb der Gewichtsstufe direkt vor dem rechten Nachbarn, sonst an deren Ende
    const before = right?.weight === weight ? right : null;

    // Sofort anzeigen: Gewicht übernehmen und die Positionen der Stufe in der neuen Reihenfolge vergeben
    moved.weight = weight;
    shown.filter((w) => w.weight === weight).forEach((w, i) => (w.position = i));
    this.works = [...this.works];

    this.moveError = '';
    try {
      await this.databaseService.moveManga(moved, weight, before);
    } catch (err) {
      this.moveError = `Verschieben fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    }
    // Ausgeblendete Werke derselben Stufe (Filter) kennt nur die Datenbank – ihren Stand übernehmen
    await this.load().catch(() => undefined);
  }

  /** Rechtsklick auf ein Werk: Kontextmenü (öffnen, Gewicht) an der Mausposition */
  openContextMenu(event: MouseEvent, work: MangaSummary): void {
    event.preventDefault();
    this.menuWork = work;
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

  /** Gewicht im Kontextmenü gewählt: Menü schließen und speichern */
  chooseWeight(work: MangaSummary, weight: number): void {
    this.menuTrigger.closeMenu();
    void this.setWeight(work, weight);
  }

  /** Gewicht setzen; das Werk steht danach am Ende seiner neuen Gewichtsstufe */
  async setWeight(work: MangaSummary, weight: number): Promise<void> {
    if (work.weight === weight) return;
    work.weight = weight;
    work.position = null;
    this.works = [...this.works];
    this.moveError = '';
    try {
      await this.databaseService.setMangaWeight(work, weight);
    } catch (err) {
      this.moveError = `Gewicht speichern fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
      await this.load();
    }
  }

  openInBackground(work: MangaSummary): void {
    this.tabService.openManga(work, false);
  }
}

function loadSort(): MangaSort {
  try {
    const saved = localStorage.getItem(SORT_KEY);
    if (SORTS.some((s) => s.value === saved)) return saved as MangaSort;
  } catch {
    // Standard verwenden
  }
  return 'weight';
}

/** Zuletzt gelesen: gelesene nach Zeitpunkt, ungelesene danach nach Hinzufügen */
function comparator(sort: MangaSort): (a: MangaSummary, b: MangaSummary) => number {
  const byTitle = (a: MangaSummary, b: MangaSummary) =>
    compareFileNames(a.title, b.title) || compareFileNames(a.artist, b.artist);
  switch (sort) {
    case 'weight':
      // Höchstes Gewicht zuerst; innerhalb einer Stufe einsortierte nach Position, übrige
      // dahinter (neueste zuerst) – wie im Backend beim Verschieben
      return (a, b) =>
        b.weight - a.weight ||
        (a.position ?? Infinity) - (b.position ?? Infinity) ||
        b.createdAt.localeCompare(a.createdAt) ||
        byTitle(a, b);
    case 'recent':
      return (a, b) =>
        (b.lastReadAt ?? '').localeCompare(a.lastReadAt ?? '') || b.createdAt.localeCompare(a.createdAt) || byTitle(a, b);
    case 'added':
      return (a, b) => b.createdAt.localeCompare(a.createdAt) || byTitle(a, b);
    case 'artist':
      return (a, b) => compareFileNames(a.artist, b.artist) || compareFileNames(a.title, b.title);
    default:
      return byTitle;
  }
}
