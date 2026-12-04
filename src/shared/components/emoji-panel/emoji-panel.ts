import {MessageBoardService} from '@core/services/message-board.service';
import {reportError} from '@core/services/report-error';
import {
  AfterViewInit,
  afterNextRender,
  Injector,
  ChangeDetectionStrategy,
  effect,
  computed,
  untracked,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  ViewChild,
  inject,
  input,
  signal,
} from '@angular/core';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import emojiData from 'unicode-emoji-json/data-by-emoji.json';
import type {BoardMessage} from '@core/interfaces/message-board';
import {DiscordMessageFormat} from '../user-message/discord-message-format/discord-message-format.component';
import { EmojiService } from '@core/services/emoji.service';
import { EmojiDisplayComponent } from '../emoji-display/emoji-display';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {
  lucideArrowLeft, lucideFlag, lucideGlobe, lucideHeart, lucideImagePlus,
  lucideLightbulb, lucidePawPrint, lucidePlus, lucideSearch, lucideSearchX,
  lucideShapes, lucideSmile, lucideUserRound, lucideUsers, lucideUtensils,
  lucideVolleyball
} from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDrawerImports } from '@spartan-ng/helm/drawer';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER, type AttachmentPickResult} from '@core/services/file-access/opaque-handle-picker';
import {
  ClickPopoverDirective,
  OverlayParentRef,
} from '../../overlay';

export interface EmojiItem {
  emoji: string;
  name: string;
  slug: string;
  group: string;
  emoji_version: string;
  unicode_version: string;
  skin_tone_support: boolean;
}

interface EmojiCategory {
  readonly label: string;
  readonly icon: string;
}

interface SkinToneOption {
  readonly label: string;
  readonly modifier: string;
  readonly color: string;
}

interface EmojiGridRow {
  readonly type: 'emojis';
  readonly id: string;
  readonly emojis: EmojiItem[];
}

interface EmojiCategoryRow {
  readonly type: 'category';
  readonly id: string;
  readonly label: string;
}

type EmojiVirtualRow = EmojiGridRow | EmojiCategoryRow;

const ALL_EMOJIS: EmojiItem[] = Object.entries(emojiData).map(([emoji, details]) => ({emoji, ...details}));
const SKIN_TONE_BASES = new Set(ALL_EMOJIS.filter(item => item.skin_tone_support && !item.emoji.includes('\u200d'))
  .map(item => item.emoji.replace(/\ufe0f/g, '')));

@Component({
  selector: 'emoji-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './emoji-panel.html',
  styleUrl: './emoji-panel.css',
  providers: [provideIcons({
    lucideArrowLeft, lucideFlag, lucideGlobe, lucideHeart, lucideImagePlus,
    lucideLightbulb, lucidePawPrint, lucidePlus, lucideSearch, lucideSearchX,
    lucideShapes, lucideSmile, lucideUserRound, lucideUsers, lucideUtensils,
    lucideVolleyball
  })],
  imports: [
    ScrollingModule,
    DiscordMessageFormat,
    EmojiDisplayComponent,
    NgIcon,
    HlmButtonImports,
    HlmDrawerImports,
    HlmEmptyImports,
    HlmInputGroupImports,
    ClickPopoverDirective,
    HlmTooltipImports,
    HlmInputImports,
  ],
})
export class EmojiPanelComponent implements AfterViewInit, OnDestroy {
  private readonly appNotifications = inject(AppNotificationService);
  readonly community = inject(CommunityEmojiService);
  private readonly boards = inject(MessageBoardService);
  readonly communityCategoryLabel = computed(() => {
    const name = this.boards.prototype.activeCommunity()?.community_name?.trim();
    return name ? `${name} emojis` : 'Community emojis';
  });
  categoryLabel(category: string): string {
    return category === 'Community' ? this.communityCategoryLabel() : category;
  }
  readonly canUploadCommunityEmoji = computed(() => this.communityEmojisEnabled() && this.boards.hasCommunityPermission(10));
  readonly communityEmojisEnabled = input(false);
  private readonly injector = inject(Injector);
  @ViewChild('uploadBack') private uploadBack?: ElementRef<HTMLButtonElement>;
  @ViewChild('uploadTrigger') private uploadTrigger?: ElementRef<HTMLButtonElement>;
  private readonly picker = inject(TRUSTED_OPAQUE_HANDLE_PICKER, {optional: true});
  private readonly emojiService = inject(EmojiService);
  private viewportResizeObserver?: ResizeObserver;

  @Input() overlayParentRef: OverlayParentRef | null = null;
  @Output() readonly emojiSelected = new EventEmitter<EmojiItem>();

  @ViewChild(CdkVirtualScrollViewport)
  private viewport?: CdkVirtualScrollViewport;
  @ViewChild('viewportWrapper')
  private viewportWrapper?: ElementRef<HTMLElement>;

  readonly columns = signal(6);
  readonly cellSize = 40;
  readonly scrollbarGutterWidth = 12;

  readonly skinTones: SkinToneOption[] = [
    { label: 'Default skin tone', modifier: '', color: '#ffcc4d' },
    { label: 'Light skin tone', modifier: '\u{1f3fb}', color: '#f7dece' },
    { label: 'Medium-light skin tone', modifier: '\u{1f3fc}', color: '#d5ab88' },
    { label: 'Medium skin tone', modifier: '\u{1f3fd}', color: '#af7e57' },
    { label: 'Medium-dark skin tone', modifier: '\u{1f3fe}', color: '#7c533e' },
    { label: 'Dark skin tone', modifier: '\u{1f3ff}', color: '#3d2e24' },
  ];

  private readonly skinToneBases = SKIN_TONE_BASES;
  readonly allEmojis = ALL_EMOJIS;
  readonly trackRow = (_index: number, row: EmojiVirtualRow): string => row.id;

  readonly categories: EmojiCategory[] = [
    { label: 'Favorites', icon: 'lucideHeart' },
    { label: 'Community', icon: 'lucideUsers' },
    { label: 'Smileys & Emotion', icon: 'lucideSmile' },
    { label: 'People & Body', icon: 'lucideUserRound' },
    { label: 'Animals & Nature', icon: 'lucidePawPrint' },
    { label: 'Food & Drink', icon: 'lucideUtensils' },
    { label: 'Travel & Places', icon: 'lucideGlobe' },
    { label: 'Activities', icon: 'lucideVolleyball' },
    { label: 'Objects', icon: 'lucideLightbulb' },
    { label: 'Symbols', icon: 'lucideShapes' },
    { label: 'Flags', icon: 'lucideFlag' },
  ];

  selectedSkinTone = this.skinTones[0];
  searchQuery = '';
  readonly virtualRows = signal(this.createVirtualRows(this.allEmojis));
  activeCategoryLabel =
    this.virtualRows().find((row) => row.type === 'category')?.label ??
    'Smileys & Emotion';
  selectedCategory = this.activeCategoryLabel;

  readonly previewMessage = input<BoardMessage | null>(null);
  readonly sampleMessage = computed(() => {
    const message = this.previewMessage();
    return message ? {...message, message: 'That looks great!', state: 'ready' as const, isForwarded: false} : null;
  });
  readonly uploadOpen = signal(false);
  readonly uploadBusy = signal(false);
  readonly uploadName = signal('');
  readonly uploadError = signal('');
  readonly uploadSelection = signal<Extract<AttachmentPickResult, {kind: 'selected'}> | null>(null);
  readonly uploadPreview = signal<string | null>(null);
  private uploadScope = '';
  private readonly uploadScopeEffect = effect(() => {
    const scope = this.community.scopeToken();
    const allowed = this.canUploadCommunityEmoji();
    untracked(() => {
      if (!allowed || (this.uploadScope && this.uploadScope !== scope)) {
        this.uploadOpen.set(false);
        this.uploadSelection.set(null);
        this.uploadPreview.set(null);
      }
    });
  });
  private readonly catalogEffect = effect(() => {
    this.community.entries();
    this.communityEmojisEnabled();
    this.emojiService.favoriteEmojiSlugs();
    untracked(() => this.refreshEmojiRows());
  });

  openUploadView(): void {
    if (!this.canUploadCommunityEmoji()) return;
    this.uploadScope = this.community.scopeToken();
    this.uploadSelection.set(null);
    this.uploadPreview.set(null);
    this.uploadName.set('');
    this.uploadError.set('');
    this.uploadOpen.set(true);
    afterNextRender(() => this.uploadBack?.nativeElement.focus(), {injector: this.injector});
  }

  closeUploadView(): void {
    this.uploadOpen.set(false);
    afterNextRender(() => {
      this.viewport?.checkViewportSize();
      this.uploadTrigger?.nativeElement.focus();
    }, {injector: this.injector});
  }

  async chooseCommunityEmoji(): Promise<void> {
    if (!this.picker || this.uploadBusy()) return;
    const previousSelection = this.uploadSelection();
    const previousPreview = this.uploadPreview();
    this.uploadBusy.set(true);
    this.uploadSelection.set(null);
    this.uploadError.set('');
    this.uploadPreview.set(null);
    try {
      const selection = await this.picker.pickAttachment(progress => {
        if (this.uploadScope === this.community.scopeToken()) this.uploadPreview.set(progress.previewDataUrl ?? null);
      }, 'community-emoji');
      if (this.uploadScope !== this.community.scopeToken()) { this.uploadOpen.set(false); return; }
      if (selection.kind === 'cancelled') {
        this.uploadSelection.set(previousSelection);
        this.uploadPreview.set(previousPreview);
        return;
      }
      if (selection.kind !== 'selected' || !selection.previewDataUrl) {
        throw new Error('Could not process this image. Choose another image or animation.');
      }
      this.uploadSelection.set(selection);
      this.uploadPreview.set(selection.previewDataUrl);
      if (!this.uploadName().trim()) this.uploadName.set((selection.displayName ?? 'emoji').replace(/\.[^.]+$/u, '').toLowerCase().replace(/[^a-z0-9_]+/gu, '_').slice(0, 32) || 'emoji');
    } catch (error) {reportError(error,'emoji-panel.ts:226');
      this.uploadError.set(error instanceof Error ? error.message : 'Could not process this image. Try another file.');
    } finally { this.uploadBusy.set(false); }
  }

  updateUploadName(event: Event): void {
    const input = event.target as HTMLInputElement;
    const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_]/gu, '').slice(0, 32);
    const value = sanitize(input.value);
    if (value !== input.value) {
      const start = sanitize(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
      const end = sanitize(input.value.slice(0, input.selectionEnd ?? input.value.length)).length;
      input.value = value;
      input.setSelectionRange(start, end);
    }
    this.uploadName.set(value);
  }

  async saveCommunityEmoji(): Promise<void> {
    const selection = this.uploadSelection();
    if (!this.canUploadCommunityEmoji() || !selection || this.uploadBusy()) return;
    if (!/^[a-zA-Z0-9_]{1,32}$/u.test(this.uploadName())) {
      this.uploadError.set('Use 1 to 32 letters, numbers or underscores.'); return;
    }
    this.uploadBusy.set(true);
    this.uploadError.set('');
    try {
      await this.community.upload(this.uploadName(), selection, this.uploadScope);
      this.closeUploadView();
      this.refreshEmojiRows();
      this.selectCategory('Community');
      this.appNotifications.sendAppNotification({level: 'success', message: 'Community emoji added'});
    } catch (error) {reportError(error,'emoji-panel.ts:258');
      this.uploadSelection.set(null);
      this.uploadError.set(error instanceof Error ? error.message : 'Could not upload this emoji. Choose the image again to retry.');
    } finally { this.uploadBusy.set(false); }
  }

  ngAfterViewInit(): void {
    const viewportWrapper = this.viewportWrapper?.nativeElement;

    if (!viewportWrapper) {
      return;
    }

    this.updateColumnCount(viewportWrapper.getBoundingClientRect().width);

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    this.viewportResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;

      if (width !== undefined) {
        this.updateColumnCount(width);
      }
    });
    this.viewportResizeObserver.observe(viewportWrapper);
  }

  ngOnDestroy(): void {
    this.viewportResizeObserver?.disconnect();
  }

  selectCategory(category: string): void {
    const index = this.virtualRows().findIndex(
      row => row.type === 'category' && row.label === category
    );
    if (index < 0) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.viewport?.scrollToIndex(index, reducedMotion ? 'auto' : 'smooth');
    this.updateStickyCategory(index);
  }

  categoryAvailable(category: string): boolean {
    return this.virtualRows().some(
      row => row.type === 'category' && row.label === category
    );
  }

  selectSkinTone(skinTone: SkinToneOption): void {
    this.selectedSkinTone = skinTone;
    this.refreshEmojiRows();
  }

  overlayParentID(): string | null {
    if (!this.overlayParentRef) {
      return null;
    }

    return typeof this.overlayParentRef === 'string'
      ? this.overlayParentRef
      : this.overlayParentRef.id;
  }

  selectEmoji(emoji: EmojiItem): void {
    this.emojiService.recordUsage(emoji.slug);

    this.refreshEmojiRows();

    this.emojiSelected.emit(emoji);
  }

  updateSearchQuery(event: Event): void {
    this.searchQuery = (event.target as HTMLInputElement).value;
    this.refreshEmojiRows();
    this.updateStickyCategory(0);
    queueMicrotask(() => this.viewport?.scrollToIndex(0));
  }

  updateStickyCategory(firstVisibleIndex: number): void {
    const virtualRows = this.virtualRows();

    for (
      let rowIndex = Math.min(firstVisibleIndex, virtualRows.length - 1);
      rowIndex >= 0;
      rowIndex--
    ) {
      const row = virtualRows[rowIndex];

      if (row.type === 'category') {
        this.activeCategoryLabel = row.label;
        this.selectedCategory = row.label;
        return;
      }
    }
  }

  private refreshEmojiRows(): void {
    const categoryEmojis = [...(this.communityEmojisEnabled() ? this.community.entries() : []).map(entry => ({emoji: entry.id, name: entry.name,
      slug: entry.id, group: 'Community', emoji_version: '', unicode_version: '', skin_tone_support: false})), ...this.allEmojis];

    const searchTerms = this.searchQuery
      .trim()
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const matchingEmojis =
      searchTerms.length === 0
        ? categoryEmojis
        : categoryEmojis.filter((emoji) => {
            const searchableText = `${emoji.name} ${emoji.slug.replace(/[_-]/g, ' ')}`
              .toLocaleLowerCase();

            return searchTerms.every((term) => searchableText.includes(term));
          });
    const emojis = matchingEmojis.map((emoji) => this.applySkinTone(emoji));

    this.virtualRows.set(this.createVirtualRows(emojis));
    this.updateStickyCategory(Math.floor((this.viewport?.measureScrollOffset() ?? 0) / this.cellSize));
    if (!this.virtualRows().length) {
      this.activeCategoryLabel = '';
      this.selectedCategory = '';
    }
  }

  private applySkinTone(emoji: EmojiItem): EmojiItem {
    const modifier = this.selectedSkinTone.modifier;

    if (!modifier || !emoji.skin_tone_support) {
      return emoji;
    }

    const tonedEmoji = this.addSkinToneModifier(emoji.emoji, modifier);

    return {
      ...emoji,
      emoji: tonedEmoji,
    };
  }

  private addSkinToneModifier(emoji: string, modifier: string): string {
    const characters = Array.from(emoji);
    let result = '';

    for (let index = 0; index < characters.length; index++) {
      const character = characters[index];
      const isEmbeddedHandshake =
        character === '\u{1f91d}' && emoji.includes('\u200d');

      result += character;

      if (this.skinToneBases.has(character) && !isEmbeddedHandshake) {
        result += modifier;

        if (characters[index + 1] === '\ufe0f') {
          index++;
        }
      }
    }

    return result;
  }

  private createVirtualRows(emojis: EmojiItem[]): EmojiVirtualRow[] {
    const emojisBySlug = new Map(emojis.map((emoji) => [emoji.slug, emoji]));
    const favoriteEmojis = this.emojiService
      .favoriteEmojiSlugs()
      .map((slug) => emojisBySlug.get(slug))
      .filter((emoji): emoji is EmojiItem => !!emoji);
    const favoriteRows: EmojiVirtualRow[] =
      favoriteEmojis.length === 0
        ? []
        : [
            {
              type: 'category',
              id: 'category-Favorites',
              label: 'Favorites',
            },
            ...this.createEmojiRows(favoriteEmojis, 'Favorites'),
          ];

    const categoryRows = this.categories
      .filter((category) => category.label !== 'Favorites')
      .flatMap((category) => {
        const categoryEmojis = emojis.filter(
          (emoji) => emoji.group === category.label
        );

        if (categoryEmojis.length === 0) {
          return [];
        }

        return [
          {
            type: 'category' as const,
            id: `category-${category.label}`,
            label: category.label,
          },
          ...this.createEmojiRows(categoryEmojis, category.label),
        ];
      });

    return [...favoriteRows, ...categoryRows];
  }

  private createEmojiRows(emojis: EmojiItem[], rowGroup: string): EmojiGridRow[] {
    const columns = this.columns();

    return Array.from(
      { length: Math.ceil(emojis.length / columns) },
      (_, rowIndex) => {
        const rowStart = rowIndex * columns;

        return {
          type: 'emojis',
          id: `${rowGroup}-${rowIndex}`,
          emojis: emojis.slice(rowStart, rowStart + columns),
        };
      }
    );
  }

  private updateColumnCount(panelWidth: number): void {
    if (!Number.isFinite(panelWidth) || panelWidth <= 0) {
      return;
    }

    const availableWidth = Math.max(0, panelWidth - this.scrollbarGutterWidth);
    const columns = Math.max(1, Math.floor(availableWidth / this.cellSize));

    if (columns === this.columns()) {
      return;
    }

    this.columns.set(columns);
    this.refreshEmojiRows();
    queueMicrotask(() => {
      this.viewport?.checkViewportSize();
      this.viewport?.scrollToIndex(0);
    });
  }
}
