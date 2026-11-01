import { Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { DatabaseService, TOP_TAG, TOP_TAG_LIMIT, TagInfo, TagPage } from '../../core/services/database.service';
import { TabService } from '../../core/services/tab.service';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/confirm-dialog/confirm-dialog.component';
import { MiddleClickDirective } from '../../shared/middle-click.directive';

/** „Alle“ zeigt zunächst so viele Tags und lädt auf Wunsch jeweils so viele nach */
const PAGE_SIZE = 10;
/** Alphabet-Leiste; „#“ steht für Tags, die nicht mit einem Buchstaben beginnen */
const ALPHABET = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
/** So lange wartet ein Klick, ob noch ein zweiter zum Doppelklick folgt */
const DOUBLE_CLICK_MS = 250;

/** Verwaltung aller Tags: anlegen, per Doppelklick umbenennen und löschen; Filter nach
 *  Anfangsbuchstabe und Suche. Angelegte Tags werden beim Speichern eines Ordners vorgeschlagen. */
@Component({
  selector: 'app-tags',
  imports: [
    FormsModule,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MiddleClickDirective,
  ],
  templateUrl: './tags.component.html',
  styleUrl: './tags.component.scss',
})
export class TagsComponent implements OnInit {
  readonly alphabet = ALPHABET;
  readonly topTagLimit = TOP_TAG_LIMIT;

  /** Angezeigte Tags (bei „Alle“ seitenweise nachgeladen) */
  tags: TagInfo[] = [];
  /** Anzahl der Tags, die zum aktuellen Filter passen */
  total = 0;
  allCount = 0;
  /** Anfangsbuchstaben, zu denen es Tags gibt */
  letters = new Set<string>();
  /** Gewählter Anfangsbuchstabe, null = alle */
  letter: string | null = null;
  search = '';

  newTag = '';
  addMessage = '';
  /** Fehlermeldung zur Liste (z. B. Grenze des Top-Tags beim Zusammenführen) */
  listMessage = '';
  /** Tag, der gerade per Doppelklick bearbeitet wird */
  editingId: number | null = null;

  private readonly databaseService = inject(DatabaseService);
  private readonly dialog = inject(MatDialog);
  private readonly tabService = inject(TabService);
  /** Zählt Anfragen, damit eine langsame ältere Antwort keine neuere überschreibt */
  private requestId = 0;
  private clickTimer?: ReturnType<typeof setTimeout>;

  /** Eingabefeld beim Erscheinen fokussieren und den Namen markieren */
  @ViewChild('editInput') set editInput(input: ElementRef<HTMLInputElement> | undefined) {
    input?.nativeElement.focus();
    input?.nativeElement.select();
  }

  get remaining(): number {
    return this.total - this.tags.length;
  }

  get nextPageSize(): number {
    return Math.min(PAGE_SIZE, this.remaining);
  }

  /** Nur „Alle“ ohne Suche wird seitenweise geladen; Buchstabe und Suche zeigen alle Treffer */
  private get paged(): boolean {
    return this.letter === null && !this.search.trim();
  }

  constructor() {
    // Zuordnungen wurden anderswo geändert (z. B. „Tags bearbeiten“): Ordneranzahlen aktualisieren
    this.databaseService.tagsChanged$.pipe(takeUntilDestroyed()).subscribe(() => this.load(true));
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  selectLetter(letter: string | null): void {
    this.letter = letter;
    this.search = '';
    this.load();
  }

  /** Die Suche läuft über alle Tags, unabhängig vom gewählten Buchstaben */
  onSearch(value: string): void {
    this.search = value;
    this.letter = null;
    this.load();
  }

  /** Liste neu laden. `keepCount` behält bei „Alle“ die bereits geladene Anzahl (nach Änderungen). */
  async load(keepCount = false): Promise<void> {
    const limit = this.paged ? Math.max(PAGE_SIZE, keepCount ? this.tags.length : 0) : undefined;
    const page = await this.fetch(0, limit);
    if (page) this.tags = page.tags;
  }

  async loadMore(): Promise<void> {
    const page = await this.fetch(this.tags.length, PAGE_SIZE);
    if (page) this.tags = [...this.tags, ...page.tags];
  }

  async addTag(): Promise<void> {
    const name = this.newTag.trim();
    if (!name) return;
    const created = await this.databaseService.addTag(name);
    if (!created) {
      this.addMessage = `„${name}“ gibt es bereits.`;
      return;
    }
    this.newTag = '';
    await this.load(true);
  }

  /** Fester Tag der Top-Galerien (Groß-/Kleinschreibung zählt nicht) */
  isTopTag(tag: TagInfo): boolean {
    return tag.name.toLowerCase() === TOP_TAG;
  }

  /** Klick öffnet die Tag-Galerie in einem neuen Tab – verzögert, damit ein Doppelklick
   *  (Umbenennen) ihn abfangen kann. Die Tags-Seite bleibt dabei offen. */
  onChipClick(event: MouseEvent, tag: TagInfo): void {
    if (event.detail > 1) return; // zweiter Klick eines Doppelklicks
    if ((event.target as HTMLElement).closest('[matChipRemove]')) return; // ✕ löscht, öffnet nicht
    clearTimeout(this.clickTimer);
    this.clickTimer = setTimeout(() => this.openGallery(tag), DOUBLE_CLICK_MS);
  }

  openGallery(tag: TagInfo): void {
    this.tabService.openTag(tag.name);
  }

  /** Mittelklick: wie im Browser im neuen Tab im Hintergrund öffnen */
  openGalleryInBackground(tag: TagInfo): void {
    this.tabService.openTag(tag.name, false);
  }

  startEdit(tag: TagInfo): void {
    clearTimeout(this.clickTimer);
    this.listMessage = '';
    this.editingId = tag.id;
  }

  cancelEdit(): void {
    this.editingId = null;
  }

  /** Umbenennen übernehmen (Enter oder Fokus verlassen). Gibt es den Namen schon als anderen Tag,
   *  wird nach Rückfrage zusammengeführt. */
  async commitEdit(tag: TagInfo, value: string): Promise<void> {
    if (this.editingId !== tag.id) return; // bereits per Enter übernommen oder abgebrochen
    this.editingId = null;

    const name = value.trim();
    if (!name || name === tag.name) return;

    // Gegen alle Tags prüfen, nicht nur die angezeigten
    const allTags = await this.databaseService.getTags();
    const target = allTags.find((t) => t.id !== tag.id && t.name.toLowerCase() === name.toLowerCase());
    if (target) {
      const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(
        ConfirmDialogComponent,
        {
          data: {
            title: 'Tags zusammenführen',
            message: `Den Tag „${target.name}“ gibt es bereits. „${tag.name}“ wird mit ihm zusammengeführt.`,
            hint: 'Alle Ordner mit einem der beiden Tags tragen danach nur noch den vorhandenen.',
            confirmLabel: 'Zusammenführen',
          },
        },
      );
      if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    }
    if (await this.run(() => this.databaseService.renameTag(tag.id, name))) {
      // Offene Tag-Tabs zeigen danach den neuen bzw. den zusammengeführten Tag
      this.tabService.renameTag(tag.name, target?.name ?? name);
    }
  }

  /** Löschen; ist der Tag Ordnern zugeordnet, vorher nachfragen */
  async deleteTag(tag: TagInfo): Promise<void> {
    if (tag.folderCount > 0) {
      const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(
        ConfirmDialogComponent,
        {
          data: {
            title: 'Tag löschen',
            message: `Der Tag „${tag.name}“ wird gelöscht und von ${tag.folderCount} ${tag.folderCount === 1 ? 'Ordner' : 'Ordnern'} entfernt.`,
            hint: 'Die Ordner und ihre Bilder bleiben erhalten.',
            confirmLabel: 'Löschen',
          },
        },
      );
      if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    }
    if (await this.run(() => this.databaseService.deleteTag(tag.id))) {
      this.tabService.closeTag(tag.name);
    }
  }

  /** Änderung ausführen und Liste neu laden; Fehler aus dem Backend (z. B. Schutz des Top-Tags)
   *  anzeigen. Gibt zurück, ob die Änderung geklappt hat. */
  private async run(change: () => Promise<void>): Promise<boolean> {
    this.listMessage = '';
    let ok = true;
    try {
      await change();
    } catch (err) {
      this.listMessage = String(err);
      ok = false;
    }
    await this.load(true);
    return ok;
  }

  /** Ausschnitt laden und Kennzahlen übernehmen; null, wenn inzwischen eine neuere Anfrage läuft */
  private async fetch(offset: number, limit?: number): Promise<TagPage | null> {
    const id = ++this.requestId;
    const page = await this.databaseService.getTagsPage(this.letter, this.search.trim(), offset, limit);
    if (id !== this.requestId) return null;
    this.total = page.total;
    this.allCount = page.allCount;
    this.letters = new Set(page.letters);
    return page;
  }
}
