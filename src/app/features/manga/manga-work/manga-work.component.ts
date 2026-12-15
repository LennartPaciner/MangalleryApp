import { ChangeDetectorRef, Component, ElementRef, HostListener, Input, OnInit, ViewChild, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { debounceTime, firstValueFrom, merge } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { ChapterInfo, DatabaseService, NamedTag } from '../../../core/services/database.service';
import { MangaTab, TabService } from '../../../core/services/tab.service';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { LoadingHintComponent } from '../../../shared/loading-hint/loading-hint.component';
import { MiddleClickDirective } from '../../../shared/middle-click.directive';
import { isTyping } from '../../../core/utils/keyboard.utils';
import {
  FolderTagsDialogComponent,
  FolderTagsDialogData,
} from '../../gallery/folder-tags-dialog/folder-tags-dialog.component';
import { MangaReaderComponent } from '../manga-reader/manga-reader.component';

/** Lesestand gesammelt neu laden: beim Lesen wird jede Seite gespeichert */
const RELOAD_DEBOUNCE_MS = 500;

/** Wo „Lesen“ bzw. „Weiterlesen“ hinführt */
interface ReadTarget {
  chapter: ChapterInfo;
  page: number;
  label: string;
}

/** Manga-Werk im Tab: Kopf mit Titelbild, Künstler, Tags und „Weiterlesen“, darunter die Kapitel
 *  mit Lesestand. Lesen öffnet die Leseansicht im selben Tab, „Zurück“ führt hierher zurück. */
@Component({
  selector: 'app-manga-work',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatChipsModule,
    MatIconModule,
    MatMenuModule,
    LoadingHintComponent,
    MiddleClickDirective,
    MangaReaderComponent,
  ],
  templateUrl: './manga-work.component.html',
  styleUrl: './manga-work.component.scss',
})
export class MangaWorkComponent implements OnInit {
  @Input({ required: true }) tab!: MangaTab;

  chapters: ChapterInfo[] = [];
  tags: NamedTag[] = [];
  loaded = false;
  error = '';
  /** Kapitel und Mausposition des offenen Kontextmenüs */
  menuChapter: ChapterInfo | null = null;
  menuX = 0;
  menuY = 0;
  /** Suche in der Kapitelliste: Kapitelnummer oder Teil des Namens */
  chapterQuery = '';

  @ViewChild(MatMenuTrigger) private menuTrigger!: MatMenuTrigger;
  @ViewChild('chapterSearch') private chapterSearch?: ElementRef<HTMLInputElement>;

  readonly tabService = inject(TabService);
  private readonly databaseService = inject(DatabaseService);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    merge(this.databaseService.readingChanged$, this.databaseService.tagsChanged$)
      .pipe(debounceTime(RELOAD_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe(() => void this.load());
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  async load(): Promise<void> {
    try {
      const [chapters, meta] = await Promise.all([
        this.databaseService.getMangaChapters(this.tab.folder),
        this.databaseService.getFolderMeta(this.tab.folder),
      ]);
      this.chapters = chapters;
      this.tags = meta.tags;
      this.tab.coverHash = chapters[0]?.coverHash ?? null;
      this.error = '';
    } catch (err) {
      this.error = `Laden fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.loaded = true;
    }
  }

  get coverUrl(): string | null {
    return this.tab.coverHash ? this.databaseService.imageUrl(this.tab.coverHash, true) : null;
  }

  get pageCount(): number {
    return this.chapters.reduce((sum, c) => sum + c.pageCount, 0);
  }

  get finishedCount(): number {
    return this.chapters.filter((c) => c.finished).length;
  }

  /** Weiterlesen beim ersten noch nicht gelesenen Kapitel – angefangene an der gemerkten Seite.
   *  So kommen als ungelesen markierte frühere Kapitel zuerst dran. Noch nichts gelesen: „Lesen“,
   *  alles gelesen: von vorn. */
  get readTarget(): ReadTarget | null {
    if (this.chapters.length === 0) return null;
    const next = this.chapters.find((c) => !c.finished);
    if (!next) return { chapter: this.chapters[0], page: 0, label: 'Von vorn lesen' };
    const page = next.page !== null && next.page < next.pageCount - 1 ? next.page : 0;
    return { chapter: next, page, label: this.hasProgress ? `Weiterlesen: ${next.name}` : 'Lesen' };
  }

  /** Mindestens ein Kapitel ist angefangen oder gelesen */
  get hasProgress(): boolean {
    return this.chapters.some((c) => c.finished || c.page !== null);
  }

  /** Ganzes Werk wieder als ungelesen markieren (mit Rückfrage) */
  async resetProgress(): Promise<void> {
    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
      data: {
        title: 'Alles als ungelesen markieren',
        message: `Der Lesestand aller ${this.chapters.length} Kapitel von „${this.tab.folder.title}“ wird zurückgesetzt.`,
        hint: 'Gelesene Kapitel und gemerkte Seiten gehen dabei verloren; die Kapitel selbst bleiben erhalten.',
        confirmLabel: 'Zurücksetzen',
      },
    });
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    try {
      await this.databaseService.resetWorkProgress(this.tab.folder);
      await this.load();
    } catch (err) {
      this.error = `Zurücksetzen fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Mindestens ein Kapitel ist noch nicht zu Ende gelesen */
  get hasUnread(): boolean {
    return this.chapters.some((c) => !c.finished);
  }

  /** Ganzes Werk als gelesen markieren (mit Rückfrage) */
  async markAllRead(): Promise<void> {
    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
      data: {
        title: 'Alles als gelesen markieren',
        message: `Alle ${this.chapters.length} Kapitel von „${this.tab.folder.title}“ werden als gelesen markiert.`,
        hint: 'Gemerkte Seiten angefangener Kapitel gehen dabei verloren.',
        confirmLabel: 'Als gelesen markieren',
      },
    });
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    try {
      await this.databaseService.markWorkRead(this.tab.folder);
      await this.load();
    } catch (err) {
      this.error = `Markieren fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Kapitel passend zur Suche. Eine Zahl sucht die Kapitelnummer (auch als Zahl im Namen,
   *  „12“ findet „Ch. 12“ und „Kapitel 012“, aber nicht „Ch. 120“), sonst Teil des Namens. */
  get shownChapters(): ChapterInfo[] {
    const query = this.chapterQuery.trim().toLowerCase();
    if (!query) return this.chapters;
    if (/^\d+([.,]\d+)?$/.test(query)) {
      const wanted = parseFloat(query.replace(',', '.'));
      return this.chapters.filter((c) => c.number === wanted || numbersIn(c.name).includes(wanted));
    }
    return this.chapters.filter((c) => c.name.toLowerCase().includes(query));
  }

  /** Enter in der Suche: ersten Treffer in neuem Tab lesen */
  openFirstMatch(): void {
    const first = this.shownChapters[0];
    if (first && this.chapterQuery.trim()) this.readChapter(first);
  }

  /** Strg+F springt in die Kapitelsuche (nur in der sichtbaren Kapitelübersicht) */
  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const input = this.chapterSearch?.nativeElement;
    if (!input || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
    if (this.el.nativeElement.offsetParent === null || (isTyping(event) && event.target !== input)) return;
    event.preventDefault();
    input.focus();
    input.select();
  }

  thumbUrl(chapter: ChapterInfo): string | null {
    return chapter.coverHash ? this.databaseService.imageUrl(chapter.coverHash, true) : null;
  }

  /** Kapitel in neuem Tab lesen (mit `activate` auch dorthin wechseln): angefangene an der
   *  gemerkten Seite, sonst von vorn */
  readChapter(chapter: ChapterInfo, activate = true): void {
    const resume = chapter.page !== null && chapter.page < chapter.pageCount - 1 ? chapter.page : 0;
    this.tabService.openManga(this.tab.folder, activate, {
      chapterId: chapter.id,
      chapterName: chapter.name,
      page: resume,
      pageCount: chapter.pageCount,
    });
  }

  read(chapter: ChapterInfo, page: number): void {
    this.tab.chapterId = chapter.id;
    this.tab.chapterName = chapter.name;
    this.tab.page = page;
    this.tab.pageCount = chapter.pageCount;
    this.tab.mode = 'reader';
  }

  /** Für ein Kapitel geöffnete Tabs schließen sich, sonst zurück zur Kapitelübersicht */
  closeReader(): void {
    if (this.tab.openedForChapter) {
      this.tabService.close(this.tab);
      return;
    }
    this.tab.mode = 'work';
    void this.load();
  }

  /** Gelesen ↔ ungelesen umschalten (ohne das Kapitel zu öffnen) */
  async toggleRead(event: MouseEvent, chapter: ChapterInfo): Promise<void> {
    event.stopPropagation();
    if (chapter.finished) await this.databaseService.resetChapterProgress(chapter.id);
    else await this.databaseService.setChapterProgress(chapter.id, Math.max(0, chapter.pageCount - 1), true);
    await this.load();
  }

  /** Lesestand eines Kapitels als kurzer Text */
  status(chapter: ChapterInfo): string {
    if (chapter.finished) return 'Gelesen';
    if (chapter.page !== null) return `Seite ${chapter.page + 1} / ${chapter.pageCount}`;
    return '';
  }

  /** Tag anklicken: Manga-Übersicht mit diesem Tag gefiltert (in der Hauptansicht) */
  showTag(tag: NamedTag): void {
    this.tabService.activate(null);
    void this.router.navigate(['/manga'], { queryParams: { tag: tag.name } });
  }

  async editTags(): Promise<void> {
    const [allTags, assigned] = await Promise.all([
      this.databaseService.getTags(),
      this.databaseService.getFolderTags(this.tab.folder),
    ]);
    const dialogRef = this.dialog.open<FolderTagsDialogComponent, FolderTagsDialogData, string[]>(
      FolderTagsDialogComponent,
      { data: { folder: this.tab.folder, allTags, assigned }, width: '600px', panelClass: 'wide-dialog' },
    );
    // Der Dialog speichert selbst; die Ansicht lädt über tagsChanged$ neu
    await firstValueFrom(dialogRef.afterClosed());
  }

  /** Rechtsklick auf ein Kapitel: eigenes Kontextmenü an der Mausposition */
  openChapterMenu(event: MouseEvent, chapter: ChapterInfo): void {
    event.preventDefault();
    this.menuChapter = chapter;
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

  /** Kapitel samt Seiten löschen (mit Rückfrage). Das letzte Kapitel nimmt das Werk mit. */
  async deleteChapter(chapter: ChapterInfo): Promise<void> {
    const last = this.chapters.length === 1;
    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
      data: {
        title: 'Kapitel löschen',
        message: `„${chapter.name}“ mit ${chapter.pageCount} ${chapter.pageCount === 1 ? 'Seite' : 'Seiten'} wird endgültig gelöscht.`,
        hint: last
          ? `Es ist das letzte Kapitel – das Werk „${this.tab.folder.title}“ wird mit gelöscht. Dies kann nicht rückgängig gemacht werden.`
          : 'Dies kann nicht rückgängig gemacht werden.',
        confirmLabel: last ? 'Kapitel und Werk löschen' : 'Löschen',
      },
    });
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    try {
      const result = await this.databaseService.deleteChapter(chapter.id);
      if (result.workDeleted) {
        this.tabService.closeFolder(this.tab.folder);
        return;
      }
      this.tabService.closeChapter(chapter.id);
      await this.load();
    } catch (err) {
      this.error = `Löschen fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Ganzes Werk samt allen Kapiteln und Seiten löschen (mit Rückfrage) */
  async deleteWork(): Promise<void> {
    const { artist, title } = this.tab.folder;
    const dialogRef = this.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
      data: {
        title: 'Manga löschen',
        message: `„${title}“ von ${artist} mit ${this.chapters.length} Kapiteln und ${this.pageCount} Seiten wird endgültig gelöscht.`,
        hint: 'Dies kann nicht rückgängig gemacht werden.',
        confirmLabel: 'Löschen',
      },
    });
    if (!(await firstValueFrom(dialogRef.afterClosed()))) return;
    try {
      await this.databaseService.deleteFolder(this.tab.folder);
      this.tabService.closeFolder(this.tab.folder);
    } catch (err) {
      this.error = `Löschen fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

/** Alle Zahlen in einem Kapitelnamen („Vol. 2 Ch. 12.5“ → 2, 12.5) */
function numbersIn(name: string): number[] {
  return (name.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => parseFloat(n.replace(',', '.')));
}
