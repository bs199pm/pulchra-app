import {computed, inject, Injectable} from '@angular/core';
import emojiData from 'unicode-emoji-json/data-by-emoji.json';
import twemoji from '@twemoji/api';
import {CommunityEmojiService} from './community-emoji.service';

const standard = new Map(Object.entries(emojiData).map(([emoji, details]) => [details.slug, emoji]));
const aliases: Readonly<Record<string, string>> = {
  smile: 'grinning_face_with_smiling_eyes', heart: 'red_heart', thumbsup: 'thumbs_up',
  thumbsdown: 'thumbs_down', joy: 'face_with_tears_of_joy', tada: 'party_popper',
};

export function standardEmojiUrl(slug: string): string | undefined {
  const emoji = standard.get(slug) ?? standard.get(aliases[slug])
    ?? (slug && twemoji.replace(slug, () => '') === '' ? slug : undefined);
  if (!emoji) return undefined;
  const normalized = emoji.includes('\u200d') ? emoji : emoji.replace(/\ufe0f/gu, '');
  return `/twemoji/svg/${twemoji.convert.toCodePoint(normalized)}.svg`;
}

@Injectable({providedIn: 'root'})
export class EmojiShortcodeService {
  private readonly community = inject(CommunityEmojiService);
  private readonly custom = computed(() => {
    const names = new Map<string, string>();
    // Stable resolution even when members have uploaded duplicate names.
    const entries = [...this.community.entries()].sort((a, b) => a.id.localeCompare(b.id));
    for (const entry of entries) {
      if (!names.has(entry.name)) names.set(entry.name, entry.id);
    }
    // Current names take priority; old message shortcodes retain their image.
    for (const entry of entries) for (const alias of entry.aliases ?? []) {
      if (!names.has(alias)) names.set(alias, entry.id);
    }
    return names;
  });
  // Image reads inside the editor track only the emojis actually in its text.
  readonly revision = computed(() => this.custom());

  suggestions(query: string, includeCommunity: boolean): string[] {
    const search = query.toLowerCase();
    const names = new Set([...standard.keys(), ...Object.keys(aliases),
      ...(includeCommunity ? this.community.entries().map(entry => entry.name) : [])]);
    return [...names].filter(name => name.toLowerCase().includes(search))
      .sort((a, b) => Number(b.toLowerCase().startsWith(search)) - Number(a.toLowerCase().startsWith(search))
        || a.length - b.length || a.localeCompare(b)).slice(0, 3);
  }

  known(slug: string): boolean { return this.custom().has(slug) || standardEmojiUrl(slug) !== undefined; }

  /** undefined means unknown; an empty URL means a known image is still loading. */
  resolve(slug: string): string | undefined {
    const id = this.custom().get(slug);
    if (id) return this.community.imageUrl(id);
    return standardEmojiUrl(slug);
  }
}
