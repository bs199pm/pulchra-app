import {reportError} from './report-error';
import { Injectable, computed, inject, signal } from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ApiService} from './api.service';
import {LoginService} from './login.service';
import twemoji from '@twemoji/api';
import {CommunityEmojiService, isCommunityEmoji} from './community-emoji.service';

interface EmojiUsage {
  readonly count: number;
  readonly score: number;
  readonly lastUsedAt: number;
}

type EmojiUsageBySlug = Record<string, EmojiUsage>;

const USAGE_SCORE_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
const FAVORITE_EMOJI_LIMIT = 12;

@Injectable({ providedIn: 'root' })
export class EmojiService {
  private readonly community = inject(CommunityEmojiService);
  private readonly api = inject(ApiService);
  private readonly login = inject(LoginService);
  private generation = 0;
  private writes: Promise<void> = Promise.resolve();
  constructor() {
    this.api.sessionChanged.pipe(takeUntilDestroyed()).subscribe(() => {this.generation++;this.usageSignal.set({});if(this.login.sessionActive())this.readUsage();});
    if(this.login.sessionActive())this.readUsage();
  }
  private readUsage():void {
    const generation=this.generation;
    void this.api.get<EmojiUsageBySlug>('/users/me/preferences/emoji-usage').then(value => {
      if(generation!==this.generation)return;
      const valid = Object.fromEntries(Object.entries(value).filter(([,usage]) => this.isEmojiUsage(usage)));
      this.usageSignal.update(current => ({...valid, ...current}));
    }).catch((caughtError) => {reportError(caughtError,'emoji.service.ts:24');return undefined;});
  }
  private readonly imageUrls = new Map<string, string>();
  private readonly retainedImages = new Map<string, HTMLImageElement>();
  private readonly usageSignal = signal<EmojiUsageBySlug>({});

  readonly favoriteEmojiSlugs = computed(() => {
    const now = Date.now();

    return Object.entries(this.usageSignal())
      .sort(([slugA, usageA], [slugB, usageB]) => {
        const scoreDifference =
          this.decayedScore(usageB, now) - this.decayedScore(usageA, now);

        if (scoreDifference !== 0) {
          return scoreDifference;
        }

        return (
          usageB.count - usageA.count ||
          usageB.lastUsedAt - usageA.lastUsedAt ||
          slugA.localeCompare(slugB)
        );
      })
      .slice(0, FAVORITE_EMOJI_LIMIT)
      .map(([slug]) => slug);
  });

  getImageUrl(emoji: string): string {
    if (isCommunityEmoji(emoji)) return this.community.imageUrl(emoji);
    const normalizedEmoji = this.normalizeIdentifier(emoji);

    if (!normalizedEmoji) {
      return '';
    }

    const cachedUrl = this.imageUrls.get(normalizedEmoji);

    if (cachedUrl) {
      return cachedUrl;
    }

    const codePoint = twemoji.convert.toCodePoint(normalizedEmoji);
    const imageUrl = `/twemoji/svg/${codePoint}.svg`;

    this.imageUrls.set(normalizedEmoji, imageUrl);
    return imageUrl;
  }

  normalizeIdentifier(identifier: string): string {
    const trimmedIdentifier = identifier.trim();

    if (!trimmedIdentifier) {
      return '';
    }

    const codePointParts = trimmedIdentifier.split(/[-_\s]+/);
    const isCodePointIdentifier = codePointParts.every((part) =>
      /^(?:u\+)?[0-9a-f]{2,6}$/i.test(part)
    );

    if (isCodePointIdentifier) {
      try {
        return String.fromCodePoint(
          ...codePointParts.map((part) =>
            Number.parseInt(part.replace(/^u\+/i, ''), 16)
          )
        );
      } catch (caughtError) {reportError(caughtError,'emoji.service.ts:95');
        return '';
      }
    }

    return trimmedIdentifier.includes('\u200d')
      ? trimmedIdentifier
      : trimmedIdentifier.replace(/\ufe0f/g, '');
  }

  retainImage(image: HTMLImageElement): void {
    const imageUrl = image.currentSrc || image.src;

    if (imageUrl && !imageUrl.startsWith('data:') && !imageUrl.startsWith('blob:') && !this.retainedImages.has(imageUrl)) {
      this.retainedImages.set(imageUrl, image);
    }
  }

  recordUsage(slug: string): void {
    const normalizedSlug = slug.trim();

    if (!normalizedSlug) {
      return;
    }

    const now = Date.now();

    this.usageSignal.update((usageBySlug) => {
      const previousUsage = usageBySlug[normalizedSlug];
      const nextUsage: EmojiUsage = {
        count: (previousUsage?.count ?? 0) + 1,
        score: (previousUsage ? this.decayedScore(previousUsage, now) : 0) + 1,
        lastUsedAt: now,
      };
      const updatedUsage = {
        ...usageBySlug,
        [normalizedSlug]: nextUsage,
      };

      const bounded=Object.fromEntries(Object.entries(updatedUsage).sort(([,a],[,b])=>b.lastUsedAt-a.lastUsedAt).slice(0,256));
      this.persistUsage(bounded);
      return bounded;
    });
  }

  private decayedScore(usage: EmojiUsage, now: number): number {
    const age = Math.max(0, now - usage.lastUsedAt);
    return usage.score * Math.pow(0.5, age / USAGE_SCORE_HALF_LIFE_MS);
  }
  private persistUsage(value: EmojiUsageBySlug): void {
    const generation=this.generation,session=this.api.sessionToken();
    this.writes=this.writes.then(async()=>{
      if(generation!==this.generation||session!==this.api.sessionToken())return;
      await this.api.put("/users/me/preferences/emoji-usage", value);
    }).catch(error=>{if(generation===this.generation)reportError(error,'emoji.usage-save');});
  }

  private isEmojiUsage(value: unknown): value is EmojiUsage {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }

    const usage = value as Record<string, unknown>;

    return (
      typeof usage['count'] === 'number' &&
      Number.isSafeInteger(usage['count']) &&
      usage['count'] > 0 &&
      typeof usage['score'] === 'number' &&
      Number.isFinite(usage['score']) &&
      usage['score'] > 0 &&
      typeof usage['lastUsedAt'] === 'number' &&
      Number.isFinite(usage['lastUsedAt']) &&
      usage['lastUsedAt'] >= 0
    );
  }
}
