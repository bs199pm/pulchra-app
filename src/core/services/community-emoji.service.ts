import {reportError} from '@core/services/report-error';
import {computed, DestroyRef, inject, Injectable, InjectionToken, signal, type Signal} from '@angular/core';
import {accountTransition} from './standard-library-bridge';
import {newRequestId} from '@pulchra/standard-library';
import {centralHost} from '@core/runtime/central-host.mjs';
export const COMMUNITY_EMOJI_HOST = new InjectionToken<() => Pick<ReturnType<typeof centralHost>, 'emojis' | 'file' | 'asset'>>('COMMUNITY_EMOJI_HOST', {providedIn:'root',factory:()=>centralHost});
type CatalogEmoji = Awaited<ReturnType<ReturnType<typeof centralHost>['emojis']['read']>>['items'][number];

import type {AttachmentPickResult} from './file-access/opaque-handle-picker';

export interface CommunityEmoji { readonly id: string; readonly name: string; readonly aliases?: readonly string[]; }
export const isCommunityEmoji = (id: string): boolean => /^ce_[0-9a-f]{28}$/u.test(id);
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

@Injectable({providedIn: 'root'})
export class CommunityEmojiService {
  private readonly host = inject(COMMUNITY_EMOJI_HOST);
  private catalog = new Map<string, CatalogEmoji>();
  private catalogAccount = accountTransition;
  private readonly scope = signal<string | null>(null);
  readonly available = computed(() => this.scope() !== null);
  readonly entries = signal<readonly CommunityEmoji[]>([]);
  private readonly byID = computed(() => new Map(this.entries().map(entry => [entry.id, entry])));
  readonly images = signal<ReadonlyMap<string, string>>(new Map());
  readonly stillImages = signal<ReadonlyMap<string, string>>(new Map());
  private readonly imageValues = new Map<string, Signal<string>>();
  private readonly reducedMotion = signal(false);
  private generation = 0;
  private context: string | null = null;

  constructor() {
    const preference = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (preference) {
      const update = () => this.reducedMotion.set(preference.matches);
      update(); preference.addEventListener('change', update);
      inject(DestroyRef).onDestroy(() => preference.removeEventListener('change', update));
    }
  }
  private refreshing: Promise<void> | null = null;
  private readonly fetching = new Set<string>();
  private readonly failed = new Set<string>();
  private readonly imageQueue: string[] = [];
  private activeImages = 0;
  private readonly ownedImageUrls = new Set<string>();
  private readonly pendingRenames = new Map<string, Parameters<ReturnType<typeof centralHost>['emojis']['change']>[0]>();

  setScope(scope: string | null, context: string | null = scope): void {
    if (scope === this.scope() && context === this.context) return;
    this.context = context;
    this.generation++;
    this.pendingRenames.clear();
    this.catalog.clear();
    this.scope.set(scope);
    this.entries.set([]);
    for (const url of this.ownedImageUrls) URL.revokeObjectURL(url);
    this.ownedImageUrls.clear();
    this.images.set(new Map());
    this.stillImages.set(new Map());
    this.imageValues.clear();
    this.fetching.clear();
    this.failed.clear();
    this.imageQueue.length = 0;
    this.refreshing = null;
    if (scope) void this.refresh().catch((caughtError) => {reportError(caughtError,'community-emoji.service.ts:41');return undefined;});
  }

  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    const task = this.loadCatalog(generation).finally(() => { if (this.refreshing === task) this.refreshing = null; });
    this.refreshing = task;
    return task;
  }

  async refreshAfterChange(): Promise<void> {
    await this.refreshing?.catch((caughtError) => {reportError(caughtError,'community-emoji.service.ts:62');return undefined;});
    if (this.available()) await this.refresh();
  }

  label(id: string): string { return this.byID().get(id)?.name ?? id; }

  private async loadCatalog(generation: number): Promise<void> {
    const scope = this.scope(); if (!scope) return;
    const transition = accountTransition;
    const catalog = new Map<string, CatalogEmoji>();
    let after = '';
    const entries = new Map<string, CommunityEmoji>();
    const cursors = new Set<string>();
    let lastID = '';
    do {
      const value = await this.host().emojis.read(scope, after);
      if (generation !== this.generation || transition !== accountTransition) return;
      if (value.scopeId !== scope) throw new Error('Community emojis changed while loading. Try again.');
      const rows = value.items, next = value.next;
      for (const item of rows) catalog.set(item.id, item);
      if (!Array.isArray(rows) || rows.length > 128 || !(next === null || (typeof next === 'string' && next.length > 0 && next.length <= 128))) throw new Error('Invalid community emoji catalog.');
      for (const row of rows) {
        if (!record(row) || typeof row['id'] !== 'string' || !isCommunityEmoji(row['id']) || row['id'] < lastID
          || typeof row['name'] !== 'string' || !/^[a-zA-Z0-9_]{1,32}$/u.test(row['name'])
          || !Array.isArray(row['aliases']) || row['aliases'].length > 32
          || !row['aliases'].every(alias => typeof alias === 'string' && /^[a-zA-Z0-9_]{1,32}$/u.test(alias))) throw new Error('Invalid community emoji.');
        const previous = entries.get(row['id']);
        if (previous && previous.name !== row['name']) throw new Error('Community emojis changed while loading. Try again.');
        const aliases = [...new Set([...(previous?.aliases ?? []), ...row['aliases'] as string[]])];
        entries.set(row['id'], {id:row['id'], name:row['name'], ...(aliases.length ? {aliases} : {})});
        lastID = row['id'];
      }
      if (next === null) break;
      if (!rows.length || cursors.has(next)) throw new Error('Invalid community emoji cursor.');
      cursors.add(next); after = next;
    } while (generation === this.generation);
    if (generation !== this.generation) return;
    if (this.catalogAccount !== transition) this.pendingRenames.clear();
    this.catalogAccount = transition;
    this.catalog = catalog;
    this.failed.clear();
    this.entries.set([...entries.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
    this.releaseRemovedImages();
  }

  private releaseRemovedImages(): void {
    const ids = new Set(this.entries().map(entry => entry.id));
    this.stillImages.update(images => new Map([...images].filter(([id]) => ids.has(id))));
    this.images.update(images => {
      const retained = new Map(images);
      for (const [id, url] of images) if (!ids.has(id)) {
        retained.delete(id);
        if (this.ownedImageUrls.delete(url)) URL.revokeObjectURL(url);
        this.imageValues.delete(id);
      }
      return retained;
    });
  }

  imageUrl(id: string): string {
    let value = this.imageValues.get(id);
    if (!value) {
      value = computed(() => (this.reducedMotion() ? this.stillImages() : this.images()).get(id) ?? '');
      this.imageValues.set(id, value);
    }
    const url = value();
    // Reading the catalog makes pending reaction images retry when sync delivers the asset.
    if (!url && this.byID().has(id) && !this.fetching.has(id) && !this.failed.has(id)) {
      this.fetching.add(id);
      this.imageQueue.push(id);
      this.drainImages();
    }
    return url ?? '';
  }

  stillImageUrl(id: string): string {
    this.imageUrl(id);
    return this.stillImages().get(id) ?? '';
  }

  private drainImages(): void {
    // Leave native IPC capacity for typing, commands and message reads.
    while (this.activeImages < 4 && this.imageQueue.length) {
      const id = this.imageQueue.shift()!;
      if (!this.byID().has(id)) { this.fetching.delete(id); continue; }
      this.activeImages++;
      void this.loadImage(id).finally(() => { this.activeImages--; this.drainImages(); });
    }
  }

  private async loadImage(id: string): Promise<void> {
    const generation = this.generation;
    try {
      const transition = accountTransition;
      const emoji = this.catalog.get(id); if (!emoji) return;
      const load = async (file: string): Promise<string> => {
        await this.host().file.download(file);
        if (generation !== this.generation || transition !== accountTransition) throw new Error('The community changed.');
        const content = await this.host().file.content(file);
        if (generation !== this.generation || transition !== accountTransition || !this.byID().has(id)) throw new Error('The community changed.');
        if (content.mimeType !== 'image/png' && content.mimeType !== 'image/apng' && content.mimeType !== 'image/webp') throw new Error('Invalid emoji image.');
        if (content.contentBase64.length > 5_592_408 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(content.contentBase64)) throw new Error('Invalid emoji image length.');
        return `data:${content.mimeType};base64,${content.contentBase64}`;
      };
      const url = await load(emoji.imageId);
      const still = emoji.stillId ? await load(emoji.stillId) : url;
      if (generation !== this.generation || transition !== accountTransition || !this.byID().has(id)) return;
      this.stillImages.update(images => new Map(images).set(id, typeof still === 'string' ? still : url));
      this.images.update(images => new Map(images).set(id, url));
    } catch (caughtError) {reportError(caughtError,'community-emoji.service.ts:169'); /* A later catalog refresh can retry an unavailable image. */ }
    finally {
      if (generation === this.generation) {
        this.fetching.delete(id);
        if (!this.images().has(id)) this.failed.add(id);
      }
    }
  }

  private async change(change: Parameters<ReturnType<typeof centralHost>['emojis']['change']>[0]['change'], key: string): Promise<void> {
    const scopeId = this.scope(); if (!scopeId) throw new Error('Open a community to use its emojis.');
    if (this.catalogAccount !== accountTransition) throw new Error('The account changed. Open its emojis again.');
    const generation = this.generation, transition = accountTransition;
    const request = this.pendingRenames.get(key) ?? {requestId:newRequestId(), scopeId, revision:0, change};
    this.pendingRenames.set(key, request);
    try { await this.host().emojis.change(request); }
    catch (error) {
      if (generation === this.generation && !(record(error) && error['uncertain'] === true)) this.pendingRenames.delete(key);
      throw error;
    }
    if (generation !== this.generation || transition !== accountTransition) return;
    await this.refreshing?.catch(() => undefined);
    if (generation !== this.generation || transition !== accountTransition) return;
    await this.refresh();
    if (generation === this.generation) this.pendingRenames.delete(key);
  }

  async upload(name: string, selection: Extract<AttachmentPickResult, {kind: 'selected'}>, expectedScope: string): Promise<void> {
    if (expectedScope !== this.scopeToken()) throw new Error('The community changed. Choose the image again.');
    if (!/^[a-zA-Z0-9_]{1,32}$/u.test(name)) throw new Error('Use a name with letters, numbers or underscores.');
    const scopeId = this.scope(); if (!scopeId) throw new Error('Open a community to use its emojis.');
    if (this.catalogAccount !== accountTransition) throw new Error('The account changed. Open its emojis again.');
    const generation = this.generation, transition = accountTransition;
    const current = () => {if (generation !== this.generation || transition !== accountTransition) throw new Error('The community changed. Choose the image again.');};
    const file = selection.sourceFile;
    if (!file || file.size < 1 || file.size > 2 * 1024 * 1024) throw new Error('Choose an emoji image of at most 2 MB.');
    if (!selection.crop) throw new Error('Choose the emoji crop before uploading.');
    const content = new Uint8Array(await file.arrayBuffer()); current();
    const contentBase64 = btoa(Array.from(content, byte => String.fromCharCode(byte)).join(''));
    const create = async (stillFrame: boolean) => {
      const asset = await this.host().asset.create({requestId:newRequestId(),scopeId,kind:'emoji',contentBase64,crop:selection.crop,stillFrame}); current();
      for (let step=0;step<35;step++) {
        const upload = await this.host().file.upload(asset.fileId); current();
        if (upload.availableRemotely) return asset;
      }
      throw new Error('Could not upload that emoji.');
    };
    const image = await create(false);
    const still = image.frames > 1 ? await create(true) : null;
    await this.refresh(); current();
    const id = `ce_${[...crypto.getRandomValues(new Uint8Array(14))].map(byte=>byte.toString(16).padStart(2,'0')).join('')}`;
    await this.change({kind:'put',emoji:{id,name,aliases:[],imageId:image.fileId,stillId:still?.fileId ?? null}},`upload:${id}`);
  }

  scopeToken(): string { return `${this.scope() ?? ''}:${this.generation}`; }

  async rename(id: string, name: string, expectedScope: string): Promise<void> {
    if (expectedScope !== this.scopeToken()) throw new Error('The community changed. Open its emojis again.');
    if (!isCommunityEmoji(id)) throw new Error('Invalid community emoji.');
    if (!/^[a-zA-Z0-9_]{1,32}$/u.test(name)) throw new Error('Use a name with letters, numbers or underscores.');
    const emoji = this.catalog.get(id); if (!emoji) throw new Error('Invalid community emoji.');
    const aliases = [...new Set([...emoji.aliases,emoji.name])];
    await this.change({kind:'put',emoji:{...emoji,name,aliases}},`rename:${id}:${name}`);
  }

  async remove(id: string, expectedScope: string): Promise<void> {
    if (expectedScope !== this.scopeToken()) throw new Error('The community changed. Open its emojis again.');
    if (!isCommunityEmoji(id)) throw new Error('Invalid community emoji.');
    await this.change({kind:'remove',emojiId:id},`remove:${id}`);
  }
}
