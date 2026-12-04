import {inject, signal} from '@angular/core';
import {PROTOTYPE_CLIENT, type PublicCommunityListing} from '@core/interfaces/prototype-api';
import {reportError} from '../report-error';

export class CommunityDiscovery {
  private readonly client = inject(PROTOTYPE_CLIENT);
  readonly listings = signal<PublicCommunityListing[]>([]);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  private revision = 0;

  clear(): void {
    this.revision++;
    this.listings.set([]);
    this.busy.set(false);
    this.error.set(null);
  }

  async search(query: string): Promise<void> {
    if (query.length > 128) return;
    const revision = ++this.revision;
    this.busy.set(true);
    this.error.set(null);
    this.listings.set([]);
    try {
      if (!this.client.searchPublicCommunities) throw new Error('Unavailable');
      const response = await this.client.searchPublicCommunities(query.trim());
      if (revision === this.revision) this.listings.set(response.listings);
    } catch (error) {
      reportError(error, 'community-discovery');
      if (revision === this.revision) this.error.set('Community discovery is unavailable. Try again when connected.');
    } finally {
      if (revision === this.revision) this.busy.set(false);
    }
  }
}
