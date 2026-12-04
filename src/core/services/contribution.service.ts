import {inject, Injectable} from '@angular/core';
import {ApiService} from './api.service';
import {toUUID} from '../utils/uuid.utils';

export interface ContributionSummary {
  messages: number;
  reactions: number;
  posts: number;
  emojisAdded: number;
  total: number;
  visibility: 'all' | 'public';
}

export type ContributionCategory = 'messages' | 'reactions' | 'posts' | 'emojisAdded' | 'total';
export type ContributionCounts = Omit<ContributionSummary, 'visibility'>;
export interface ContributionBreakdown {
  communities: readonly {communityId: string; name: string; counts: ContributionCounts}[];
  other: ContributionCounts;
  total: ContributionCounts;
}

const categories: readonly ContributionCategory[] = ['messages', 'reactions', 'posts', 'emojisAdded', 'total'];
function readCounts(value: unknown): ContributionCounts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid contribution breakdown.');
  const row = {emojisAdded: 0, ...value} as Record<string, unknown>;
  if (Object.keys(row).length !== 4 || Object.keys(row).some(key => !categories.slice(0, 4).includes(key as ContributionCategory))
    || Object.values(row).some(count => typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)) throw new Error('Invalid contribution breakdown.');
  const counts = row as unknown as ContributionCounts;
  const total = counts.messages + counts.reactions + counts.posts + counts.emojisAdded;
  if (!Number.isSafeInteger(total)) throw new Error('Invalid contribution breakdown.');
  return {...counts, total};
}

@Injectable({providedIn: 'root'})
export class ContributionService {
  private readonly api = inject(ApiService);

  async getBreakdown(): Promise<ContributionBreakdown> {
    const value = await this.api.get<unknown>('/users/me/contributions/breakdown');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid contribution breakdown.');
    const row = value as Record<string, unknown>;
    if (Object.keys(row).length !== 3 || !Array.isArray(row['communities'])) throw new Error('Invalid contribution breakdown.');
    const seen = new Set<string>();
    const communities = row['communities'].map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid contribution breakdown.');
      const entry = item as Record<string, unknown>;
      if (Object.keys(entry).length !== 3 || typeof entry['communityId'] !== 'string' || !/^(?:scope_[a-z2-7]{51}[aq])$/u.test(entry['communityId'])
        || seen.has(entry['communityId']) || typeof entry['name'] !== 'string' || !entry['name'].trim()) throw new Error('Invalid contribution breakdown.');
      seen.add(entry['communityId']);
      return {communityId: entry['communityId'], name: entry['name'], counts: readCounts(entry['counts'])};
    });
    const other = readCounts(row['other']);
    const total = readCounts(row['total']);
    for (const category of categories) {
      const sum = communities.reduce((sum, entry) => sum + entry.counts[category], other[category]);
      if (!Number.isSafeInteger(sum) || sum !== total[category]) throw new Error('Contribution breakdown does not match the total.');
    }
    return {communities, other, total};
  }

  async getSummary(userID: string, ownProfile: boolean): Promise<ContributionSummary> {
    const value = await this.api.get<unknown>(`/users/${toUUID(userID)}/contributions`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Contribution totals could not be read.');
    // Older peers omit the new category. Their original totals remain valid.
    const row = {emojisAdded: 0, ...value} as Record<string, unknown>;
    const fields = ['messages', 'reactions', 'posts', 'emojisAdded', 'total', 'visibility'];
    if (Object.keys(row).length !== fields.length || Object.keys(row).some(key => !fields.includes(key))
      || fields.slice(0, 5).some(key => typeof row[key] !== 'number' || !Number.isSafeInteger(row[key]) || (row[key] as number) < 0)
      || row['visibility'] !== (ownProfile ? 'all' : 'public')) throw new Error('Contribution totals could not be read.');
    const summary = row as unknown as ContributionSummary;
    const sum = summary.messages + summary.reactions + summary.posts + summary.emojisAdded;
    if (!Number.isSafeInteger(sum) || sum !== summary.total) throw new Error('Contribution totals could not be read.');
    return {...summary};
  }
}
