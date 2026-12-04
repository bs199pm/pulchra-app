import {
  Component,
  EventEmitter,
  OnDestroy,
  Output,
  inject,
  signal,
  computed,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Subscription } from 'rxjs';
import { KlipyService } from '@core/services/klipy.service';
import { GoogleIconComponent } from '../google-icon/google-icon';
import { ClickPopoverDirective } from '../../overlay';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDrawerImports } from '@spartan-ng/helm/drawer';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { PermissionService } from '@core/services/permission.service';
import { Skeleton } from '../skeleton/skeleton';

interface GifCategory {
  readonly label: string;
  readonly imageUrl: string;
  readonly query: string;
}

type GifResultRequest =
  | { readonly type: 'trending' }
  | { readonly type: 'search'; readonly query: string };

interface GifResult {
  readonly id: string;
  readonly title: string;
  readonly imageUrl: string;
  readonly width?: number;
  readonly height?: number;
  readonly slug?: string;
}

interface KlipyFileAsset {
  readonly url: string;
  readonly width?: number;
  readonly height?: number;
}

const KLIPY_COLLECTION_KEYS = [
  'data',
  'result',
  'results',
  'items',
  'gifs',
  'categories',
  'content',
  'contents',
] as const;

const KLIPY_IMAGE_KEYS = [
  'gif',
  'tinygif',
  'mediumgif',
  'nanogif',
  'preview',
  'image',
  'media',
  'url',
  'gif_url',
  'gifUrl',
  'media_url',
  'mediaUrl',
  'src',
  'thumbnail',
  'thumbnail_url',
  'thumbnailUrl',
  'preview_url',
  'previewUrl',
] as const;

@Component({
  selector: 'gif-search',
  templateUrl: './gif-search.html',
  styleUrl: './gif-search.css',
  imports: [
    ClickPopoverDirective,
    GoogleIconComponent,
    HlmButtonImports,
    HlmDrawerImports,
    HlmInputGroupImports,
    NgTemplateOutlet,
    Skeleton,
  ],
})
export class GifSearchComponent implements OnDestroy {
  readonly categoryLoadingPlaceholders = [0, 1, 2, 3, 4, 5];
  readonly gifLoadingPlaceholders = [0, 1, 2, 3, 4, 5, 6, 7];
  readonly gifLoadMorePlaceholders = [0, 1, 2, 3];

  private readonly klipyService = inject(KlipyService);
  private readonly permissions = inject(PermissionService);
  private readonly resultsPerPage = 24;
  private readonly scrollLoadThreshold = 160;
  private categoriesLoaded = false;
  private categoriesSubscription?: Subscription;
  private gifRequestSubscription?: Subscription;
  private activeResultRequest?: GifResultRequest;
  private currentPage = 0;
  private readonly hasMoreResults = signal(false);
  private destroyed = false;

  @Output() readonly gifSelected = new EventEmitter<string>();

  readonly categories = signal<GifCategory[]>([]);
  readonly categoryError = signal('');
  readonly errorMessage = signal('');
  readonly gifResults = signal<GifResult[]>([]);
  readonly isLoadingCategories = signal(false);
  readonly isLoadingGifs = signal(false);
  readonly isLoadingMoreGifs = signal(false);
  readonly loadMoreError = signal('');
  readonly resultTitle = signal('');
  readonly searchQuery = signal('');
  readonly showingResults = signal(false);
  readonly trendingCategory = {
    label: 'Trending GIFs',
  } as const;
  readonly canOpenPicker = computed(() =>
    this.permissions.canAny(['gif.search', 'gif.trending.list'])
  );
  readonly canSearch = computed(() => this.permissions.can('gif.search'));
  readonly canBrowseCategories = computed(() =>
    this.permissions.can('gif.category.list') && this.canSearch()
  );
  readonly canBrowseTrending = computed(() => this.permissions.can('gif.trending.list'));

  ngOnDestroy(): void {
    this.destroyed = true;
    this.categoriesSubscription?.unsubscribe();
    this.gifRequestSubscription?.unsubscribe();
  }

  categoryBackground(category: GifCategory): string | null {
    return `url("${category.imageUrl}")`;
  }

  gifAspectRatio(gif: GifResult): string {
    if (gif.width && gif.height) {
      return `${gif.width} / ${gif.height}`;
    }

    return '16 / 9';
  }

  onSearchInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.searchQuery.set(target?.value ?? '');
  }

  onSearchEnter(): void {
    if (!this.canSearch()) {
      return;
    }

    const query = this.searchQuery().trim();

    if (!query) {
      this.showCategories();
      return;
    }

    this.loadSearchResults(query);
  }

  onResultsScroll(event: Event): void {
    const scrollContainer = event.currentTarget as HTMLElement | null;

    if (!scrollContainer) {
      return;
    }

    const remainingScrollDistance =
      scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;

    if (remainingScrollDistance <= this.scrollLoadThreshold) {
      this.loadNextPage();
    }
  }

  loadNextPage(): void {
    if (
      !this.activeResultRequest ||
      !this.canRunRequest(this.activeResultRequest) ||
      this.isLoadingGifs() ||
      this.isLoadingMoreGifs() ||
      !this.hasMoreResults()
    ) {
      return;
    }

    this.requestGifPage(this.currentPage + 1, true);
  }

  openCategory(category: GifCategory): void {
    if (!this.canSearch()) {
      return;
    }

    this.searchQuery.set('');
    this.loadSearchResults(category.query, category.label);
  }

  openTrending(): void {
    if (!this.canBrowseTrending()) {
      return;
    }

    this.searchQuery.set('');
    this.startGifRequest('Trending GIFs', { type: 'trending' });
  }

  selectGif(gif: GifResult, close: () => void): void {
    this.gifSelected.emit(gif.imageUrl);
    this.searchQuery.set('');
    this.showCategories();
    close();
  }

  showCategories(): void {
    this.gifRequestSubscription?.unsubscribe();
    this.gifResults.set([]);
    this.errorMessage.set('');
    this.isLoadingGifs.set(false);
    this.resetPagination();
    this.resultTitle.set('');
    this.showingResults.set(false);
  }

  loadKlipyCategories(): void {
    if (!this.canBrowseCategories() || this.categoriesLoaded) {
      return;
    }

    this.categoriesLoaded = true;
    this.categoryError.set('');
    this.isLoadingCategories.set(true);
    this.categoriesSubscription = this.klipyService.getGifCategories().subscribe({
      next: (response) => {
        this.scheduleStateUpdate(() => {
          const klipyCategories = this.toKlipyCategories(response);

          this.categories.set(klipyCategories);
          this.categoryError.set(
            klipyCategories.length === 0 ? 'No Klipy categories are available.' : ''
          );
          this.isLoadingCategories.set(false);
        });
      },
      error: () => {
        this.scheduleStateUpdate(() => {
          this.categoriesLoaded = false;
          this.categories.set([]);
          this.categoryError.set('Could not load Klipy categories.');
          this.isLoadingCategories.set(false);
        });
      },
    });
  }

  retryKlipyCategories(): void {
    this.categoriesLoaded = false;
    this.loadKlipyCategories();
  }

  private loadSearchResults(query: string, title = query): void {
    const trimmedQuery = query.trim();

    if (!trimmedQuery) {
      this.showCategories();
      return;
    }

    this.startGifRequest(title, { type: 'search', query: trimmedQuery });
  }

  private startGifRequest(title: string, request: GifResultRequest): void {
    if (!this.canRunRequest(request)) {
      return;
    }

    this.gifRequestSubscription?.unsubscribe();
    this.activeResultRequest = request;
    this.currentPage = 0;
    this.errorMessage.set('');
    this.gifResults.set([]);
    this.isLoadingGifs.set(true);
    this.isLoadingMoreGifs.set(false);
    this.loadMoreError.set('');
    this.hasMoreResults.set(true);
    this.resultTitle.set(title);
    this.showingResults.set(true);
    this.requestGifPage(1, false);
  }

  private requestGifPage(page: number, append: boolean): void {
    const request = this.activeResultRequest;

    if (!request || !this.canRunRequest(request)) {
      return;
    }

    this.loadMoreError.set('');

    if (append) {
      this.isLoadingMoreGifs.set(true);
    }

    const request$ =
      request.type === 'trending'
        ? this.klipyService.getTrendingGifs({
            page,
            perPage: this.resultsPerPage,
          })
        : this.klipyService.searchGifs(request.query, {
            page,
            perPage: this.resultsPerPage,
          });

    this.gifRequestSubscription = request$.subscribe({
      next: (response) =>
        this.scheduleStateUpdate(() => this.finishGifRequest(response, page, append)),
      error: () => this.scheduleStateUpdate(() => this.failGifRequest(append)),
    });
  }

  private finishGifRequest(response: unknown, page: number, append: boolean): void {
    const pageResults = this.toKlipyGifResults(response);
    const nextResults = append
      ? this.appendUniqueGifResults(this.gifResults(), pageResults)
      : pageResults;

    this.currentPage = page;
    this.gifResults.set(nextResults);
    this.errorMessage.set(!append && pageResults.length === 0 ? 'No GIFs found.' : '');
    this.hasMoreResults.set(pageResults.length >= this.resultsPerPage);
    this.isLoadingGifs.set(false);
    this.isLoadingMoreGifs.set(false);
  }

  private failGifRequest(append: boolean): void {
    if (append) {
      this.loadMoreError.set('Could not load more GIFs.');
    } else {
      this.gifResults.set([]);
      this.errorMessage.set('Could not load GIFs.');
    }

    this.isLoadingGifs.set(false);
    this.isLoadingMoreGifs.set(false);
  }

  private canRunRequest(request: GifResultRequest): boolean {
    return this.permissions.can(
      request.type === 'trending' ? 'gif.trending.list' : 'gif.search'
    );
  }

  private appendUniqueGifResults(
    existingResults: GifResult[],
    pageResults: GifResult[]
  ): GifResult[] {
    const existingIDs = new Set(existingResults.map((gif) => gif.id));
    const uniquePageResults = pageResults.filter((gif) => !existingIDs.has(gif.id));

    return [...existingResults, ...uniquePageResults];
  }

  private resetPagination(): void {
    this.activeResultRequest = undefined;
    this.currentPage = 0;
    this.hasMoreResults.set(false);
    this.isLoadingMoreGifs.set(false);
    this.loadMoreError.set('');
  }

  private toKlipyCategories(response: unknown): GifCategory[] {
    const categories: GifCategory[] = [];

    for (const item of this.extractItems(response)) {
      const record = this.asRecord(item);
      const rawLabel = this.firstString(record, [
        'category',
        'name',
        'title',
        'label',
        'term',
        'searchterm',
      ]);
      const imageUrl = this.findImageUrl(record);

      if (!rawLabel || !imageUrl) {
        continue;
      }

      categories.push({
        label: this.toCategoryLabel(rawLabel),
        query:
          this.firstString(record, ['query', 'category', 'slug', 'searchterm']) ??
          rawLabel,
        imageUrl,
      });
    }

    return categories;
  }

  private toCategoryLabel(value: string): string {
    return value.replace(/\b\p{L}/gu, (character) => character.toLocaleUpperCase());
  }

  private toKlipyGifResults(response: unknown): GifResult[] {
    const results: GifResult[] = [];

    this.extractItems(response).forEach((item, index) => {
      const record = this.asRecord(item);
      const klipyFileAsset = record ? this.findKlipyFileAsset(record) : undefined;
      const imageUrl = klipyFileAsset?.url ?? this.findImageUrl(record);

      if (!imageUrl) {
        return;
      }

      const slug = this.firstString(record, ['slug']);
      const title = this.firstString(record, [
        'title',
        'name',
        'content_description',
        'description',
        'alt_text',
      ]);

      results.push({
        id: this.firstString(record, ['id', 'content_id', 'slug']) ?? `${imageUrl}-${index}`,
        title: title ?? 'GIF',
        imageUrl,
        width: klipyFileAsset?.width,
        height: klipyFileAsset?.height,
        slug,
      });
    });

    return results;
  }

  private extractItems(value: unknown): unknown[] {
    const directItems = this.extractDirectItems(value);

    if (directItems.length > 0) {
      return directItems;
    }

    return this.extractNestedItems(value);
  }

  private extractDirectItems(value: unknown): unknown[] {
    const record = this.asRecord(value);

    if (!record) {
      return [];
    }

    for (const key of KLIPY_COLLECTION_KEYS) {
      const candidate = record[key];

      if (Array.isArray(candidate) && candidate.some((item) => this.hasDirectImageUrl(item))) {
        return candidate;
      }

      const nestedItems = this.extractDirectItems(candidate);

      if (nestedItems.length > 0) {
        return nestedItems;
      }
    }

    return [];
  }

  private extractNestedItems(value: unknown): unknown[] {
    if (Array.isArray(value)) {
      if (value.some((item) => this.hasDirectImageUrl(item))) {
        return value;
      }

      return value.flatMap((item) => this.extractNestedItems(item));
    }

    const record = this.asRecord(value);

    if (!record) {
      return [];
    }

    const nestedItems: unknown[] = [];

    for (const item of Object.values(record)) {
      nestedItems.push(...this.extractNestedItems(item));
    }

    return nestedItems;
  }

  private hasDirectImageUrl(value: unknown): boolean {
    return !!this.findImageUrl(value);
  }

  private findImageUrl(value: unknown): string | undefined {
    if (typeof value === 'string') {
      return this.isImageUrl(value) ? value : undefined;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        const imageUrl = this.findImageUrl(item);

        if (imageUrl) {
          return imageUrl;
        }
      }

      return undefined;
    }

    const record = this.asRecord(value);

    if (!record) {
      return undefined;
    }

    const klipyFileUrl = this.findKlipyFileAsset(record)?.url;

    if (klipyFileUrl) {
      return klipyFileUrl;
    }

    for (const key of KLIPY_IMAGE_KEYS) {
      const imageUrl = this.findImageUrl(record[key]);

      if (imageUrl) {
        return imageUrl;
      }
    }

    for (const item of Object.values(record)) {
      const imageUrl = this.findImageUrl(item);

      if (imageUrl) {
        return imageUrl;
      }
    }

    return undefined;
  }

  private findKlipyFileAsset(record: Record<string, unknown>): KlipyFileAsset | undefined {
    const file = this.asRecord(record['file']);

    if (!file) {
      return undefined;
    }

    for (const sizeKey of ['sm', 'md', 'xs', 'hd']) {
      const size = this.asRecord(file[sizeKey]);
      const gif = this.asRecord(size?.['gif']);
      const url = gif?.['url'];

      if (typeof url === 'string' && this.isImageUrl(url)) {
        return {
          url,
          width: this.toPositiveNumber(gif?.['width']),
          height: this.toPositiveNumber(gif?.['height']),
        };
      }
    }

    return undefined;
  }

  private firstString(
    record: Record<string, unknown> | undefined,
    keys: string[]
  ): string | undefined {
    if (!record) {
      return undefined;
    }

    for (const key of keys) {
      const value = record[key];

      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }

    return undefined;
  }

  private isImageUrl(value: string): boolean {
    const trimmedValue = value.trim();

    if (!trimmedValue.startsWith('http')) {
      return false;
    }

    const lowerValue = trimmedValue.toLowerCase();

    if (['.gif', '.webp', '.png', '.jpg', '.jpeg'].some((extension) => lowerValue.includes(extension))) {
      return true;
    }

    return ['gif', 'image', 'media', 'cdn', 'klipy'].some((fragment) =>
      lowerValue.includes(fragment)
    );
  }

  private asRecord(value: unknown): Record<string, unknown> | undefined {
    if (typeof value !== 'object' || value === null) {
      return undefined;
    }

    return value as Record<string, unknown>;
  }

  private toPositiveNumber(value: unknown): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return undefined;
    }

    return value;
  }

  private scheduleStateUpdate(update: () => void): void {
    setTimeout(() => {
      if (!this.destroyed) {
        update();
      }
    });
  }
}
